// Chromium Blink 4x WaveShaper oversampling - behavioural port for the ANAE
// native engine (M2.5-05c drive alignment).
//
// Reference implementations (pinned Chromium commit
// 39095d03d67beb956ec7983cb4a51833536dc894):
//
//   third_party/blink/renderer/modules/webaudio/wave_shaper_handler.cc
//     - the 4x chain itself: up-sampler -> up-sampler -> 4096-point curve ->
//       down-sampler -> down-sampler, run in sub-blocks of 128 frames for a
//       standard render quantum; WaveShaperCurveValues() linear interpolation.
//   third_party/blink/renderer/platform/audio/up_sampler.cc
//     - MakeKernel(128): Blackman-windowed sinc with a half-sample offset;
//       even output samples are the source delayed by half the kernel; odd
//       samples are the direct convolution.
//   third_party/blink/renderer/platform/audio/down_sampler.cc
//     - MakeReducedKernel(256): the odd taps of the 256-tap half-band filter;
//       the convolution runs on the odd input samples and the 0.5 centre tap
//       is added from a 128-sample (source-rate) delay line.
//   third_party/blink/renderer/platform/audio/direct_convolver.cc and
//   third_party/blink/renderer/platform/audio/vector_math_scalar.h
//     - Conv(): dest[i] = sum_j source[i + j] * filter[kernel_size - 1 - j],
//       i.e. a causal FIR over a history of kernel_size - 1 samples.
//
// Copyright (C) 2013 Google Inc. All rights reserved.
// Use of this source code is governed by a BSD-style license (reproduced in
// packages/native-engine/THIRD_PARTY_NOTICES.md).
//
// The behaviour is a port, not a verbatim copy: Blink's AudioFloatArray /
// base::span plumbing, the SimpleFFTConvolver path used when an input block is
// larger than 128 frames, and the fdlibm sin/cos used for the kernel are not
// reproduced. The kernels are generated here with the C library's double
// sin/cos and stored as float32 (the upstream values are float32 as well; the
// libm vs fdlibm difference is at most one double ulp before the float32
// rounding), and the resamplers are written in a sample-streaming form whose
// output does not depend on the host's block splits. For a 128-frame render
// quantum this is sample-for-sample the backend chain of
// wave_shaper_handler.cc: 128 up-sampler taps in both stages, 256-tap
// half-band down-sampling in both stages, 4096-point curve in between.
//
// Chain group delay at 48 kHz, counted in 1x frames:
//   up1  64 (kernel_size / 2 at the 1x rate)
//   up2  64 / 2 = 32   (kernel_size / 2 at the 2x rate)
//   down2 64 / 2 = 32  (destination rate 2x)
//   down1 64           (destination rate 1x)
//   total 192 frames, matching the value measured on the reference host in
//   M2.5-05b (results-05b/analysis/seven-consolidated.json chainLatencyFrames).

#ifndef ANAE_NATIVE_BLINK_OVERSAMPLING_H_
#define ANAE_NATIVE_BLINK_OVERSAMPLING_H_

#include <array>
#include <cmath>
#include <cstddef>
#include <cstring>

namespace anae {
namespace oversampling {

constexpr int kUpKernelSize = 128;      // UpSampler::MakeKernel(kKernelSize)
constexpr int kDownKernelSize = 256;    // DownSampler::MakeReducedKernel(kKernelSize)
constexpr int kReducedKernelSize = kDownKernelSize / 2;
constexpr int kHalfSize = kUpKernelSize / 2;       // 64: even-path delay
constexpr int kDownHalfSize = kDownKernelSize / 2; // 128: centre-tap delay line
constexpr int kHistorySize = kUpKernelSize - 1;    // 127: FIR history length
constexpr int kChainLatencyFrames = 64 + 32 + 32 + 64;  // 192 at 48 kHz

struct Kernels {
    // UpSampler kernel: windowed sinc with the half-sample (odd output) offset.
    std::array<float, kUpKernelSize> up{};
    // DownSampler reduced kernel: odd taps of the half-band filter.
    std::array<float, kReducedKernelSize> down{};
};

namespace detail {

inline double blackman(double x) {
    constexpr double kAlpha = 0.16;
    const double a0 = 0.5 * (1.0 - kAlpha);
    const double a1 = 0.5;
    const double a2 = 0.5 * kAlpha;
    constexpr double kPi = 3.14159265358979323846;
    return a0 - a1 * std::cos(2.0 * kPi * x) + a2 * std::cos(4.0 * kPi * x);
}

inline Kernels makeKernels() {
    constexpr double kPi = 3.14159265358979323846;
    Kernels kernels;
    {
        // UpSampler::MakeKernel(128).
        const int n = kUpKernelSize;
        const int halfSize = n / 2;
        const double subsampleOffset = -0.5;
        for (int i = 0; i < n; ++i) {
            const double s = kPi * (i - halfSize - subsampleOffset);
            const double sinc = s != 0.0 ? std::sin(s) / s : 1.0;
            const double x = (i - subsampleOffset) / static_cast<double>(n);
            kernels.up[static_cast<size_t>(i)] = static_cast<float>(sinc * blackman(x));
        }
    }
    {
        // DownSampler::MakeReducedKernel(256): only the odd terms are stored;
        // the even terms are zero except the centre 0.5 handled at run time.
        const int n = kDownKernelSize;
        const int halfSize = n / 2;
        constexpr double kSincScaleFactor = 0.5;
        for (int i = 1; i < n; i += 2) {
            const double s = kSincScaleFactor * kPi * (i - halfSize);
            double sinc = s != 0.0 ? std::sin(s) / s : 1.0;
            sinc *= kSincScaleFactor;
            const double x = static_cast<double>(i) / static_cast<double>(n);
            kernels.down[static_cast<size_t>((i - 1) / 2)] =
                static_cast<float>(sinc * blackman(x));
        }
    }
    return kernels;
}

}  // namespace detail

// Process-wide kernel set. Built on the first plan compile (control side); the
// render path only reads it. All drive nodes in a process share it.
inline const Kernels& kernels() {
    static const Kernels value = detail::makeKernels();
    return value;
}

// UpSampler state: the even output path is the input delayed by kHalfSize
// samples; the odd path is the FIR over the causal input history.
struct UpSamplerState {
    std::array<float, kHalfSize> previous{};   // last 64 input samples
    std::array<float, kHistorySize> history{}; // last 127 input samples
};

// DownSampler state: the half-band convolution runs on the odd input samples
// (odd[i] = y[2i - 1]) and the 0.5 centre tap comes from a 128-sample delay
// line of the input.
struct DownSamplerState {
    std::array<float, kDownHalfSize> delayLine{};
    int delayIndex = 0;
    std::array<float, kHistorySize> history{}; // last 127 odd-stream samples
    float previous = 0.0f;                     // y[2i - 1] for the next output
};

// Per-channel oversampling chain, carried across `swap` by the engine.
struct DriveChainState {
    UpSamplerState up1;
    UpSamplerState up2;
    DownSamplerState down1;
    DownSamplerState down2;
};

// 2x up-sampler. `source` holds `count` frames; `destination` must hold
// 2*count. `work` must hold kHistorySize + count floats. This is Blink's
// UpSampler::Process with the 128-frame input block generalised to any count:
// even output 2m = x[m - 64], odd output 2m+1 = sum_n kernel[n] * x[m - n].
inline void processUpSampler(const Kernels& kernel, UpSamplerState& state,
    const float* source, int count, float* destination, float* work) {
    if (count <= 0) return;
    std::memcpy(work, state.history.data(), sizeof(float) * kHistorySize);
    std::memcpy(work + kHistorySize, source, sizeof(float) * static_cast<size_t>(count));
    const int base = kHistorySize;
    for (int m = 0; m < count; ++m) {
        destination[2 * m] = m < kHalfSize ? state.previous[static_cast<size_t>(m)]
                                           : source[m - kHalfSize];
        // dest = sum_n kernel[n] * x[m - n]; work holds history + chunk, so
        // x[m - n] is work[base + m - n].
        float sum = kernel.up[0] * work[base + m];
        for (int n = 1; n < kUpKernelSize; ++n) {
            sum += kernel.up[static_cast<size_t>(n)] * work[base + m - n];
        }
        destination[2 * m + 1] = sum;
    }
    // Shift the history: last kHistorySize samples of work.
    std::memcpy(state.history.data(), work + count, sizeof(float) * kHistorySize);
    // Even-path delay line: last kHalfSize source samples.
    if (count >= kHalfSize) {
        std::memcpy(state.previous.data(), source + count - kHalfSize, sizeof(float) * kHalfSize);
    } else {
        std::memmove(state.previous.data(), state.previous.data() + count,
            sizeof(float) * static_cast<size_t>(kHalfSize - count));
        std::memcpy(state.previous.data() + (kHalfSize - count), source,
            sizeof(float) * static_cast<size_t>(count));
    }
}

// 2x down-sampler. `source` holds `count` frames (even); `destination` must
// hold count/2. `work` must hold kHistorySize + count/2 floats. This is
// Blink's DownSampler::Process: odd[i] = source[2i - 1] convolved with the
// reduced kernel, plus 0.5 * source[2i - 128] from the delay line.
inline void processDownSampler(const Kernels& kernel, DownSamplerState& state,
    const float* source, int count, float* destination, float* work) {
    const int half = count / 2;
    if (half <= 0) return;
    std::memcpy(work, state.history.data(), sizeof(float) * kHistorySize);
    float* odd = work + kHistorySize;
    odd[0] = state.previous;
    for (int i = 1; i < half; ++i) odd[i] = source[2 * i - 1];
    const int base = kHistorySize;
    for (int i = 0; i < half; ++i) {
        float sum = kernel.down[0] * odd[i];
        for (int n = 1; n < kReducedKernelSize; ++n) {
            sum += kernel.down[static_cast<size_t>(n)] * work[base + i - n];
        }
        // 0.5 centre tap: y[2i - 128] is the oldest sample in the delay line.
        const float centre = 0.5f * state.delayLine[static_cast<size_t>(state.delayIndex)];
        destination[i] = sum + centre;
        state.delayLine[static_cast<size_t>(state.delayIndex)] = source[2 * i];
        state.delayIndex = (state.delayIndex + 1) & (kDownHalfSize - 1);
        state.delayLine[static_cast<size_t>(state.delayIndex)] = source[2 * i + 1];
        state.delayIndex = (state.delayIndex + 1) & (kDownHalfSize - 1);
    }
    // Shift the odd-stream history: last kHistorySize samples of the work
    // buffer (history + this block's odd samples).
    std::memcpy(state.history.data(), work + half, sizeof(float) * kHistorySize);
    state.previous = source[count - 1];
}

}  // namespace oversampling
}  // namespace anae

#endif  // ANAE_NATIVE_BLINK_OVERSAMPLING_H_

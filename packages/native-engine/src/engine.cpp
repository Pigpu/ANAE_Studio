// ANAE native engine - miniaudio Node Graph implementation.
//
// Consumes one prepared `anae-native-plan/1` (see NATIVE_PLAN.md), compiles it
// into a miniaudio node graph of custom nodes, and renders blocks without any
// allocation, locking or JSON parsing on the render path. All parsing, sample
// decoding and node/split/convert allocation happens in ane_engine_create and
// ane_engine_swap on the control side.
//
// The Web Audio renderer (packages/renderer-webaudio/src/index.ts) is the sound
// reference. Per-module differences are recorded in README.md and
// work/m2-5-native-engine/results-engine.json.
//
// MINIAUDIO_IMPLEMENTATION lives in miniaudio.c; this file only includes the
// header. Build-time flags: -DMA_NO_DEVICE_IO -DMA_NO_ENCODING -DMA_NO_DECODING
// -DMA_NO_ENGINE -DMA_NO_RESOURCE_MANAGER, plus -DMA_NO_THREADING for wasm.
//
// ---------------------------------------------------------------------------
// Third-party attribution
//
// miniaudio 0.11.26 (commit 877ea4a7c2601c7b0f2a44e83dfac42e6470fea6) is
// linked as a build dependency under its public-domain (Unlicense) / MIT-0
// dual license; its full text is embedded at the end of miniaudio.h.
//
// The `anae.compressor@0.1.0` and `anae.limiter@0.1.0` modules are a behavioural
// port of Chromium Blink's DynamicsCompressor:
//
//     Copyright (C) 2011 Google Inc. All rights reserved.
//     Source: third_party/blink/renderer/platform/audio/dynamics_compressor.cc
//     Pinned commit: 39095d03d67beb956ec7983cb4a51833536dc894
//
// That upstream source is distributed under a BSD 3-Clause style license which
// requires retaining the copyright notice, the conditions and the disclaimer
// for source redistribution and reproducing them for binary redistribution.
// The complete statement, the pinned file fingerprint and the verification
// command are in `packages/native-engine/THIRD_PARTY_NOTICES.md`, which
// `build.ps1` ships next to every binary artifact.
// ---------------------------------------------------------------------------

#include "../include/anae_native.h"

#include "miniaudio.h"

#include "blink_oversampling.h"
#include "blink_periodic_wave.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#if defined(__wasm32__)
#define ANE_EXPORT(name) __attribute__((export_name(name)))
#elif defined(ANE_BUILD_DLL)
#define ANE_EXPORT(name) __declspec(dllexport)
#else
#define ANE_EXPORT(name)
#endif

#if defined(ANE_ENGINE_NO_TIMING)
#define ANE_TIMING 0
#else
#define ANE_TIMING 1
#endif

namespace {

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

// A fixed thread-local buffer rather than std::string: the WASM/wasm32-wasi
// build must not pull in C++ exception or thread-exit registration machinery.
thread_local char g_lastError[512] = {0};

void setError(const std::string& code, const std::string& message) {
    std::snprintf(g_lastError, sizeof(g_lastError), "%s: %s", code.c_str(), message.c_str());
}

void clearError() { g_lastError[0] = '\0'; }

// ---------------------------------------------------------------------------
// Allocation callbacks: count allocation calls that happen inside render.
// ---------------------------------------------------------------------------

thread_local bool g_inRender = false;
thread_local unsigned g_renderAllocations = 0;

void* countedMalloc(size_t size, void*) {
    if (g_inRender) ++g_renderAllocations;
    return std::malloc(size);
}
void* countedRealloc(void* ptr, size_t size, void*) {
    if (g_inRender) ++g_renderAllocations;
    return std::realloc(ptr, size);
}
void countedFree(void* ptr, void*) {
    if (g_inRender) ++g_renderAllocations;
    std::free(ptr);
}
const ma_allocation_callbacks kAllocator{nullptr, countedMalloc, countedRealloc, countedFree};

// ---------------------------------------------------------------------------
// Minimal JSON reader (control side only). The value tree is freed again after
// the plan has been compiled.
// ---------------------------------------------------------------------------

struct Json {
    enum class Type { Null, Bool, Number, String, Array, Object };
    Type type = Type::Null;
    bool boolean = false;
    double number = 0.0;
    std::string text;
    std::vector<Json> items;
    std::vector<std::pair<std::string, Json>> fields;

    bool isObject() const { return type == Type::Object; }
    bool isArray() const { return type == Type::Array; }
    bool isNumber() const { return type == Type::Number; }
    bool isString() const { return type == Type::String; }

    const Json* find(const char* key) const {
        for (const auto& field : fields)
            if (field.first == key) return &field.second;
        return nullptr;
    }
};

class JsonParser {
  public:
    JsonParser(const char* data, size_t length) : cursor_(data), end_(data + length) {}

    bool parse(Json& out, std::string& error) {
        skipSpace();
        if (!parseValue(out, 0)) { error = error_; return false; }
        skipSpace();
        if (cursor_ != end_) { error = "trailing characters after JSON value"; return false; }
        return true;
    }

  private:
    const char* cursor_;
    const char* end_;
    std::string error_;

    void skipSpace() {
        while (cursor_ < end_) {
            const char c = *cursor_;
            if (c == ' ' || c == '\t' || c == '\r' || c == '\n') ++cursor_;
            else break;
        }
    }

    bool fail(const char* message) {
        if (error_.empty()) error_ = message;
        return false;
    }

    bool literal(const char* text) {
        const size_t length = std::strlen(text);
        if (static_cast<size_t>(end_ - cursor_) < length) return false;
        for (size_t i = 0; i < length; ++i)
            if (cursor_[i] != text[i]) return false;
        cursor_ += length;
        return true;
    }

    static void appendUtf8(std::string& out, unsigned code) {
        if (code < 0x80) {
            out.push_back(static_cast<char>(code));
        } else if (code < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (code >> 6)));
            out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xE0 | (code >> 12)));
            out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
        }
    }

    static int hexDigit(char c) {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    }

    bool parseString(std::string& out) {
        if (cursor_ >= end_ || *cursor_ != '"') return fail("expected a string");
        ++cursor_;
        out.clear();
        while (cursor_ < end_) {
            const char c = *cursor_++;
            if (c == '"') return true;
            if (static_cast<unsigned char>(c) < 0x20) return fail("control character in string");
            if (c != '\\') { out.push_back(c); continue; }
            if (cursor_ >= end_) return fail("truncated escape");
            const char escape = *cursor_++;
            switch (escape) {
                case '"': out.push_back('"'); break;
                case '\\': out.push_back('\\'); break;
                case '/': out.push_back('/'); break;
                case 'b': out.push_back('\b'); break;
                case 'f': out.push_back('\f'); break;
                case 'n': out.push_back('\n'); break;
                case 'r': out.push_back('\r'); break;
                case 't': out.push_back('\t'); break;
                case 'u': {
                    if (end_ - cursor_ < 4) return fail("truncated \\u escape");
                    unsigned code = 0;
                    for (int i = 0; i < 4; ++i) {
                        const int digit = hexDigit(cursor_[i]);
                        if (digit < 0) return fail("bad \\u escape");
                        code = (code << 4) | static_cast<unsigned>(digit);
                    }
                    cursor_ += 4;
                    if (code >= 0xD800 && code <= 0xDBFF && end_ - cursor_ >= 6
                        && cursor_[0] == '\\' && cursor_[1] == 'u') {
                        unsigned low = 0;
                        bool ok = true;
                        for (int i = 0; i < 4; ++i) {
                            const int digit = hexDigit(cursor_[2 + i]);
                            if (digit < 0) { ok = false; break; }
                            low = (low << 4) | static_cast<unsigned>(digit);
                        }
                        if (ok && low >= 0xDC00 && low <= 0xDFFF) {
                            const unsigned combined = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
                            out.push_back(static_cast<char>(0xF0 | (combined >> 18)));
                            out.push_back(static_cast<char>(0x80 | ((combined >> 12) & 0x3F)));
                            out.push_back(static_cast<char>(0x80 | ((combined >> 6) & 0x3F)));
                            out.push_back(static_cast<char>(0x80 | (combined & 0x3F)));
                            cursor_ += 6;
                            break;
                        }
                    }
                    appendUtf8(out, code);
                    break;
                }
                default: return fail("unknown escape");
            }
        }
        return fail("unterminated string");
    }

    bool parseNumber(double& out) {
        const char* start = cursor_;
        if (cursor_ < end_ && (*cursor_ == '-' || *cursor_ == '+')) ++cursor_;
        bool any = false;
        while (cursor_ < end_ && *cursor_ >= '0' && *cursor_ <= '9') { ++cursor_; any = true; }
        if (cursor_ < end_ && *cursor_ == '.') {
            ++cursor_;
            while (cursor_ < end_ && *cursor_ >= '0' && *cursor_ <= '9') { ++cursor_; any = true; }
        }
        if (!any) return fail("bad number");
        if (cursor_ < end_ && (*cursor_ == 'e' || *cursor_ == 'E')) {
            ++cursor_;
            if (cursor_ < end_ && (*cursor_ == '-' || *cursor_ == '+')) ++cursor_;
            bool exponentAny = false;
            while (cursor_ < end_ && *cursor_ >= '0' && *cursor_ <= '9') { ++cursor_; exponentAny = true; }
            if (!exponentAny) return fail("bad exponent");
        }
        const std::string token(start, static_cast<size_t>(cursor_ - start));
        char* parseEnd = nullptr;
        out = std::strtod(token.c_str(), &parseEnd);
        if (parseEnd == nullptr || *parseEnd != '\0') return fail("bad number");
        return true;
    }

    bool parseValue(Json& out, int depth) {
        if (depth > 200) return fail("JSON nesting too deep");
        skipSpace();
        if (cursor_ >= end_) return fail("unexpected end of JSON");
        const char c = *cursor_;
        if (c == '{') {
            ++cursor_;
            out.type = Json::Type::Object;
            skipSpace();
            if (cursor_ < end_ && *cursor_ == '}') { ++cursor_; return true; }
            for (;;) {
                std::string key;
                if (!parseString(key)) return false;
                skipSpace();
                if (cursor_ >= end_ || *cursor_ != ':') return fail("expected ':'");
                ++cursor_;
                Json value;
                if (!parseValue(value, depth + 1)) return false;
                out.fields.emplace_back(std::move(key), std::move(value));
                skipSpace();
                if (cursor_ < end_ && *cursor_ == ',') { ++cursor_; skipSpace(); continue; }
                if (cursor_ < end_ && *cursor_ == '}') { ++cursor_; return true; }
                return fail("expected ',' or '}'");
            }
        }
        if (c == '[') {
            ++cursor_;
            out.type = Json::Type::Array;
            skipSpace();
            if (cursor_ < end_ && *cursor_ == ']') { ++cursor_; return true; }
            for (;;) {
                Json value;
                if (!parseValue(value, depth + 1)) return false;
                out.items.push_back(std::move(value));
                skipSpace();
                if (cursor_ < end_ && *cursor_ == ',') { ++cursor_; skipSpace(); continue; }
                if (cursor_ < end_ && *cursor_ == ']') { ++cursor_; return true; }
                return fail("expected ',' or ']'");
            }
        }
        if (c == '"') {
            out.type = Json::Type::String;
            return parseString(out.text);
        }
        if (c == 't') { out.type = Json::Type::Bool; out.boolean = true; return literal("true"); }
        if (c == 'f') { out.type = Json::Type::Bool; out.boolean = false; return literal("false"); }
        if (c == 'n') { out.type = Json::Type::Null; return literal("null"); }
        out.type = Json::Type::Number;
        return parseNumber(out.number);
    }
};

bool jsonNumber(const Json* value, double& out) {
    if (value == nullptr || !value->isNumber() || !std::isfinite(value->number)) return false;
    out = value->number;
    return true;
}

bool jsonInteger(const Json* value, long long& out) {
    double number = 0.0;
    if (!jsonNumber(value, number)) return false;
    if (number < -9.0e15 || number > 9.0e15) return false;
    if (std::floor(number) != number) return false;
    out = static_cast<long long>(number);
    return true;
}

bool jsonString(const Json* value, std::string& out) {
    if (value == nullptr || !value->isString()) return false;
    out = value->text;
    return true;
}

// ---------------------------------------------------------------------------
// Base64 + deterministic PRNG helpers (must match the Web Audio renderer).
// ---------------------------------------------------------------------------

int decodeBase64Char(char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

bool decodeBase64(const std::string& text, std::vector<unsigned char>& out, std::string& error) {
    out.clear();
    out.reserve((text.size() / 4) * 3 + 3);
    int accumulator = 0;
    int bits = 0;
    for (char c : text) {
        if (c == '=' || c == '\n' || c == '\r' || c == ' ' || c == '\t') continue;
        const int value = decodeBase64Char(c);
        if (value < 0) { error = "invalid base64 character"; return false; }
        accumulator = (accumulator << 6) | value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back(static_cast<unsigned char>((accumulator >> bits) & 0xFF));
        }
    }
    return true;
}

unsigned fnv1a32(const std::string& text) {
    // FNV-1a 32 bit with explicit unsigned wrap-around. The reference writes the
    // multiply as Math.imul(hash, 16777619), i.e. modulo 2^32; doing the same in
    // signed 32 bit arithmetic is undefined in C++ and clang -O2 folded it to a
    // wrong constant, which silently changed every noise/reverb seed.
    unsigned hash = 2166136261u;
    for (char c : text) {
        hash ^= static_cast<unsigned char>(c);
        hash *= 16777619u;
    }
    return hash;
}

// Exact port of randomSequence() from packages/renderer-webaudio/src/index.ts.
struct RandomSequence {
    uint32_t state = 0;
    explicit RandomSequence(uint32_t seed) : state(seed) {}
    // Returns the same double value as randomSequence() in the Web Audio
    // renderer; callers keep double precision and only round when writing the
    // float32 output sample.
    double next() {
        // Math.imul is a 32-bit modulo-2^32 multiply; use unsigned arithmetic so
        // the wrap is well defined (the previous signed casts were UB under -O2).
        state += 0x6D2B79F5u;
        uint32_t value = state;
        value = (value ^ (value >> 15)) * (value | 1u);
        const uint32_t mixed = (value ^ (value >> 7)) * (value | 61u);
        value ^= value + mixed;
        return static_cast<double>(value ^ (value >> 14)) / 4294967296.0;
    }
};

double fractional(double value) { return value - std::floor(value); }

// ---------------------------------------------------------------------------
// Automation: the AudioParam schedule produced by scheduleParameter() in the
// Web Audio renderer. base at t=0, a step to envelope[0].value at
// envelope[0].timeSeconds, then linear ramps between the remaining points.
//
// Evaluation follows Chrome's AudioParamTimeline: every event owns the first
// integer frame F = ceil(timeSeconds * sampleRate) at which it takes effect
// (AudioParamTimeline compares `event->Time() * sample_rate` against the frame),
// and a linear ramp uses `clamp(frame / sampleRate, time1, time2)`. Evaluating
// the envelope in whole frames instead of "frame * (1/sampleRate)" seconds is
// what keeps the step/ramp boundaries sample-accurate against Chrome.
// ---------------------------------------------------------------------------

struct Automation {
    double base = 0.0;
    double sampleRate = 48000.0;
    std::vector<double> times;
    std::vector<double> values;
    std::vector<long long> frames;

    void assign(double baseValue, const std::vector<std::pair<double, double>>* envelope, double rate) {
        base = baseValue;
        sampleRate = rate;
        times.clear();
        values.clear();
        frames.clear();
        if (envelope == nullptr) return;
        times.reserve(envelope->size());
        values.reserve(envelope->size());
        frames.reserve(envelope->size());
        for (const auto& point : *envelope) {
            times.push_back(point.first);
            values.push_back(point.second);
            frames.push_back(static_cast<long long>(std::ceil(point.first * rate)));
        }
    }

    double eval(long long frame) const {
        if (times.empty()) return base;
        if (frame < frames[0]) return base;
        size_t index = 0;
        while (index + 1 < frames.size() && frames[index + 1] <= frame) ++index;
        if (index + 1 >= frames.size()) return values[index];
        const double time0 = times[index];
        const double time1 = times[index + 1];
        if (!(time1 > time0)) return values[index];
        double sampleTime = static_cast<double>(frame) / sampleRate;
        if (sampleTime < time0) sampleTime = time0;
        if (sampleTime > time1) sampleTime = time1;
        const double ratio = (sampleTime - time0) / (time1 - time0);
        return values[index] + ratio * (values[index + 1] - values[index]);
    }
};

// ---------------------------------------------------------------------------
// Waveform helpers.
// ---------------------------------------------------------------------------

constexpr double kPi = 3.14159265358979323846;

double polyBlep(double phase, double dt) {
    if (dt <= 0.0) return 0.0;
    if (phase < dt) {
        const double t = phase / dt;
        return t + t - t * t - 1.0;
    }
    if (phase > 1.0 - dt) {
        const double t = (phase - 1.0) / dt;
        return t * t + t + t + 1.0;
    }
    return 0.0;
}

// ---------------------------------------------------------------------------
// Impulse responses for anae.reverb@0.1.0 and anae.modal-resonator@0.1.0.
//
// These are deliberate re-implementations of reverbImpulse() / modalImpulse() in
// packages/renderer-webaudio/src/index.ts, including the float32 rounding order:
// the Web Audio reference writes each generated sample into a Float32Array, so
// the energy normalisation of the reverb reads back the float32 values while the
// modal resonator accumulates the pre-rounded double. Both details are kept so
// the native IR matches the reference in every bit that reaches the convolver.
// ---------------------------------------------------------------------------

std::vector<float> buildReverbImpulse(unsigned planSeed, const std::string& nodeId,
    double tailSeconds, int sampleRate) {
    const long long length = std::max<long long>(
        1, static_cast<long long>(std::ceil(tailSeconds * static_cast<double>(sampleRate))));
    std::vector<float> impulse(static_cast<size_t>(length), 0.0f);
    const std::string seedText = std::to_string(planSeed) + ":" + nodeId + ":reverb";
    RandomSequence random(fnv1a32(seedText));
    double energy = 0.0;
    for (long long index = 0; index < length; ++index) {
        const double decay = std::exp((-6.907755 * static_cast<double>(index)) / static_cast<double>(length));
        const double value = (random.next() * 2.0 - 1.0) * decay;
        impulse[static_cast<size_t>(index)] = static_cast<float>(value);
        energy += value * value;
    }
    const double scale = energy > 0.0 ? 1.0 / std::sqrt(energy) : 0.0;
    for (long long index = 0; index < length; ++index) {
        impulse[static_cast<size_t>(index)] = static_cast<float>(
            static_cast<double>(impulse[static_cast<size_t>(index)]) * scale);
    }
    return impulse;
}

std::vector<float> buildModalImpulse(double frequency, double decaySeconds, int sampleRate) {
    static const double ratios[4] = {1.0, 2.756, 5.404, 8.933};
    static const double amplitudes[4] = {1.0, 0.55, 0.35, 0.22};
    const long long length = std::max<long long>(
        1, static_cast<long long>(std::ceil(decaySeconds * static_cast<double>(sampleRate))));
    std::vector<float> impulse(static_cast<size_t>(length), 0.0f);
    const double nyquist = static_cast<double>(sampleRate) * 0.5;
    double energy = 0.0;
    for (long long index = 0; index < length; ++index) {
        const double time = static_cast<double>(index) / static_cast<double>(sampleRate);
        const double decay = std::exp((-6.907755278982137 * time) / decaySeconds);
        double sample = 0.0;
        for (int mode = 0; mode < 4; ++mode) {
            const double modeFrequency = frequency * ratios[mode];
            if (modeFrequency >= nyquist * 0.98) continue;
            sample += amplitudes[mode] * std::sin(2.0 * kPi * modeFrequency * time);
        }
        sample *= decay;
        impulse[static_cast<size_t>(index)] = static_cast<float>(sample);
        energy += sample * sample;
    }
    const double scale = energy > 0.0 ? 1.0 / std::sqrt(energy) : 0.0;
    for (long long index = 0; index < length; ++index) {
        impulse[static_cast<size_t>(index)] = static_cast<float>(
            static_cast<double>(impulse[static_cast<size_t>(index)]) * scale);
    }
    return impulse;
}

// ---------------------------------------------------------------------------
// Zero-latency staged FFT convolution.
//
// The Web Audio reference uses ConvolverNode. Chrome's Reverb implementation is
// a direct-convolution first stage followed by FFT stages whose own block
// latency equals the stage's impulse-response offset, so the total latency is
// zero. This is the same scheme with the same partition sizes (first stage 128
// taps direct, then FFT sizes 256, 512, ... capped at 16384; a stage whose
// offset exceeds its chunk size is fed through an explicit input delay, exactly
// like Chrome's ReverbConvolverStage pre-delay).
//
// Everything is prepared in buildConvolver(); process() only reads and writes
// prepared buffers, so the render path stays allocation free.
// ---------------------------------------------------------------------------

struct Fft {
    int size = 0;
    std::vector<std::complex<double>> twiddles;
    std::vector<unsigned> reverse;

    void init(int frameSize) {
        size = frameSize;
        reverse.resize(static_cast<size_t>(size));
        int logSize = 0;
        while ((1 << logSize) < size) ++logSize;
        for (int index = 0; index < size; ++index) {
            unsigned reversed = 0;
            for (int bit = 0; bit < logSize; ++bit) {
                if (index & (1 << bit)) reversed |= 1u << (logSize - 1 - bit);
            }
            reverse[static_cast<size_t>(index)] = reversed;
        }
        twiddles.resize(static_cast<size_t>(size) / 2);
        for (int index = 0; index < size / 2; ++index) {
            const double angle = -2.0 * kPi * static_cast<double>(index) / static_cast<double>(size);
            twiddles[static_cast<size_t>(index)] = std::complex<double>(std::cos(angle), std::sin(angle));
        }
    }

    void transform(std::complex<double>* data, bool inverse) const {
        for (int index = 0; index < size; ++index) {
            const unsigned target = reverse[static_cast<size_t>(index)];
            if (index < static_cast<int>(target)) std::swap(data[index], data[static_cast<size_t>(target)]);
        }
        for (int length = 2; length <= size; length <<= 1) {
            const int half = length / 2;
            const int stride = size / length;
            for (int start = 0; start < size; start += length) {
                for (int index = 0; index < half; ++index) {
                    std::complex<double> factor = twiddles[static_cast<size_t>(index * stride)];
                    if (inverse) factor = std::conj(factor);
                    const std::complex<double> even = data[start + index];
                    const std::complex<double> odd = data[start + index + half] * factor;
                    data[start + index] = even + odd;
                    data[start + index + half] = even - odd;
                }
            }
        }
        if (inverse) {
            const double scale = 1.0 / static_cast<double>(size);
            for (int index = 0; index < size; ++index) data[index] *= scale;
        }
    }
};

// Chrome FFTConvolver state for one channel of one FFT stage.
struct FftConvolverState {
    std::vector<std::complex<double>> input;   // fftSize, second half stays zero
    std::vector<double> output;                // fftSize/2 latency line
    std::vector<double> overlap;               // fftSize/2 overlap-add tail
    int readWrite = 0;
};

struct ConvolverStage {
    bool direct = false;
    int offset = 0;    // impulse-response offset of this stage
    int chunk = 0;     // partition size (fftSize/2 for FFT stages)
    int taps = 0;      // impulse-response taps actually handled here
    int fftSize = 0;   // 0 for the direct stage
    int fftLog = 0;
    std::vector<double> directTaps;
    std::vector<std::complex<double>> kernel;  // fftSize spectrum
    std::vector<std::complex<double>> work;    // fftSize scratch for one convolution
    std::vector<FftConvolverState> channelStates;
    std::vector<std::vector<double>> directHistory;  // per channel ring, size chunk
    int historyIndex = 0;
    std::vector<std::vector<double>> delay;    // per channel pre-delay ring (offset - chunk)
    int delayFrames = 0;                       // offset - chunk, 0 when none
    int delayIndex = 0;
};

struct ConvolverBank {
    int channels = 1;
    int irFrames = 0;
    std::vector<Fft> ffts;  // indexed by log2(fftSize)
    std::vector<ConvolverStage> stages;
    std::vector<float> tail;       // blockFrames scratch: one channel of convolution
    std::vector<float> stageInput; // blockFrames scratch: delayed stage input
    std::vector<float> stageOutput;// blockFrames scratch: stage convolution output

    void build(const std::vector<float>& impulse, int channelCount, int blockFrames) {
        channels = channelCount;
        irFrames = static_cast<int>(impulse.size());
        stages.clear();
        ffts.assign(24, Fft{});
        tail.assign(static_cast<size_t>(std::max(1, blockFrames)), 0.0f);
        stageInput.assign(static_cast<size_t>(std::max(1, blockFrames)), 0.0f);
        stageOutput.assign(static_cast<size_t>(std::max(1, blockFrames)), 0.0f);
        int offset = 0;
        int fftSize = 256;
        bool firstStage = true;
        while (offset < irFrames) {
            const int chunk = firstStage ? 128 : fftSize / 2;
            const int taps = std::min(chunk, irFrames - offset);
            ConvolverStage stage;
            stage.offset = offset;
            stage.chunk = chunk;
            stage.taps = taps;
            if (firstStage) {
                stage.direct = true;
                stage.directTaps.assign(impulse.begin() + offset, impulse.begin() + offset + taps);
                stage.directTaps.resize(static_cast<size_t>(chunk), 0.0);
                stage.directHistory.assign(static_cast<size_t>(channels),
                    std::vector<double>(static_cast<size_t>(chunk), 0.0));
            } else {
                stage.fftSize = fftSize;
                stage.fftLog = 0;
                while ((1 << stage.fftLog) < fftSize) ++stage.fftLog;
                if (ffts[static_cast<size_t>(stage.fftLog)].size == 0)
                    ffts[static_cast<size_t>(stage.fftLog)].init(fftSize);
                stage.kernel.assign(static_cast<size_t>(fftSize), std::complex<double>(0.0, 0.0));
                for (int index = 0; index < taps; ++index)
                    stage.kernel[static_cast<size_t>(index)] = std::complex<double>(
                        static_cast<double>(impulse[static_cast<size_t>(offset + index)]), 0.0);
                const Fft& fft = ffts[static_cast<size_t>(stage.fftLog)];
                fft.transform(stage.kernel.data(), false);
                stage.work.assign(static_cast<size_t>(fftSize), std::complex<double>(0.0, 0.0));
                stage.channelStates.resize(static_cast<size_t>(channels));
                for (FftConvolverState& state : stage.channelStates) {
                    state.input.assign(static_cast<size_t>(fftSize), std::complex<double>(0.0, 0.0));
                    state.output.assign(static_cast<size_t>(fftSize / 2), 0.0);
                    state.overlap.assign(static_cast<size_t>(fftSize / 2), 0.0);
                    state.readWrite = 0;
                }
                stage.delayFrames = std::max(0, offset - chunk);
                if (stage.delayFrames > 0) {
                    stage.delay.assign(static_cast<size_t>(channels),
                        std::vector<double>(static_cast<size_t>(stage.delayFrames), 0.0));
                }
                stage.delayIndex = 0;
            }
            stages.push_back(std::move(stage));
            offset += taps;
            if (!firstStage) fftSize = std::min(fftSize * 2, 16384);
            firstStage = false;
        }
    }

    // Copies the render state of a compatible bank (same IR shape) so a plan
    // swap keeps the convolution history instead of restarting it.
    void copyState(const ConvolverBank& source) {
        for (size_t stageIndex = 0; stageIndex < stages.size() && stageIndex < source.stages.size(); ++stageIndex) {
            ConvolverStage& target = stages[stageIndex];
            const ConvolverStage& old = source.stages[stageIndex];
            if (target.direct != old.direct || target.fftSize != old.fftSize
                || target.offset != old.offset || target.chunk != old.chunk) continue;
            target.historyIndex = old.historyIndex;
            target.delayIndex = old.delayIndex;
            for (size_t channel = 0; channel < target.directHistory.size()
                && channel < old.directHistory.size(); ++channel) {
                target.directHistory[channel] = old.directHistory[channel];
            }
            for (size_t channel = 0; channel < target.delay.size() && channel < old.delay.size(); ++channel) {
                target.delay[channel] = old.delay[channel];
            }
            for (size_t channel = 0; channel < target.channelStates.size()
                && channel < old.channelStates.size(); ++channel) {
                target.channelStates[channel].input = old.channelStates[channel].input;
                target.channelStates[channel].output = old.channelStates[channel].output;
                target.channelStates[channel].overlap = old.channelStates[channel].overlap;
                target.channelStates[channel].readWrite = old.channelStates[channel].readWrite;
            }
        }
    }

    void processFftStage(ConvolverStage& stage, int channel, const float* input, float* output, int frames) {
        FftConvolverState& state = stage.channelStates[static_cast<size_t>(channel)];
        const Fft& fft = ffts[static_cast<size_t>(stage.fftLog)];
        const int half = stage.fftSize / 2;
        int index = 0;
        int readWrite = state.readWrite;
        while (index < frames) {
            const int count = std::min(frames - index, half - readWrite);
            for (int sample = 0; sample < count; ++sample) {
                state.input[static_cast<size_t>(readWrite + sample)] = std::complex<double>(
                    static_cast<double>(input[index + sample]), 0.0);
                output[index + sample] = static_cast<float>(state.output[static_cast<size_t>(readWrite + sample)]);
            }
            index += count;
            readWrite += count;
            if (readWrite == half) {
                // state.input holds the time-domain block in its first half and
                // stays zero in its second half (Chrome FFTConvolver invariant).
                // The transform product runs in a separate scratch buffer so the
                // inverse-transform result never pollutes the input block.
                for (int sample = 0; sample < half; ++sample) stage.work[static_cast<size_t>(sample)] = state.input[static_cast<size_t>(sample)];
                for (int sample = half; sample < stage.fftSize; ++sample)
                    stage.work[static_cast<size_t>(sample)] = std::complex<double>(0.0, 0.0);
                fft.transform(stage.work.data(), false);
                for (int bin = 0; bin < stage.fftSize; ++bin)
                    stage.work[static_cast<size_t>(bin)] *= stage.kernel[static_cast<size_t>(bin)];
                fft.transform(stage.work.data(), true);
                for (int sample = 0; sample < half; ++sample) {
                    const double value = stage.work[static_cast<size_t>(sample)].real()
                        + state.overlap[static_cast<size_t>(sample)];
                    state.output[static_cast<size_t>(sample)] = value;
                    state.overlap[static_cast<size_t>(sample)] =
                        stage.work[static_cast<size_t>(half + sample)].real();
                }
                readWrite = 0;
            }
        }
        state.readWrite = readWrite;
    }

    // Produces the pure convolution of `input` (interleaved, channels) into
    // `output` (interleaved, same layout). No dry/wet mix here.
    void process(const float* input, int frames, float* output) {
        const int channelCount = channels;
        for (int channel = 0; channel < channelCount; ++channel) {
            float* accumulation = tail.data();
            for (int frame = 0; frame < frames; ++frame) accumulation[frame] = 0.0f;
            for (ConvolverStage& stage : stages) {
                if (stage.direct) {
                    std::vector<double>& history = stage.directHistory[static_cast<size_t>(channel)];
                    const int chunk = stage.chunk;
                    int writeIndex = stage.historyIndex;
                    for (int frame = 0; frame < frames; ++frame) {
                        history[static_cast<size_t>(writeIndex)] = static_cast<double>(input[frame * channelCount + channel]);
                        double value = 0.0;
                        int readIndex = writeIndex;
                        for (int tap = 0; tap < chunk; ++tap) {
                            value += stage.directTaps[static_cast<size_t>(tap)] * history[static_cast<size_t>(readIndex)];
                            if (--readIndex < 0) readIndex = chunk - 1;
                        }
                        accumulation[frame] += static_cast<float>(value);
                        if (++writeIndex >= chunk) writeIndex = 0;
                    }
                    stage.historyIndex = writeIndex;
                } else {
                    if (stage.delayFrames > 0) {
                        std::vector<double>& delayLine = stage.delay[static_cast<size_t>(channel)];
                        int delayIndex = stage.delayIndex;
                        for (int frame = 0; frame < frames; ++frame) {
                            stageInput[static_cast<size_t>(frame)] =
                                static_cast<float>(delayLine[static_cast<size_t>(delayIndex)]);
                            delayLine[static_cast<size_t>(delayIndex)] = static_cast<double>(
                                input[frame * channelCount + channel]);
                            if (++delayIndex >= stage.delayFrames) delayIndex = 0;
                        }
                        stage.delayIndex = delayIndex;
                    } else {
                        for (int frame = 0; frame < frames; ++frame)
                            stageInput[static_cast<size_t>(frame)] = input[frame * channelCount + channel];
                    }
                    processFftStage(stage, channel, stageInput.data(), stageOutput.data(), frames);
                    for (int frame = 0; frame < frames; ++frame)
                        accumulation[frame] += stageOutput[static_cast<size_t>(frame)];
                }
            }
            for (int frame = 0; frame < frames; ++frame)
                output[frame * channelCount + channel] = accumulation[frame];
        }
    }
};

// ---------------------------------------------------------------------------
// Port of Blink's DynamicsCompressor (third_party/blink/renderer/platform/
// audio/dynamics_compressor.cc, BSD-style license, see README.md "Licenses").
// It is the implementation behind Chrome's DynamicsCompressorNode, so the
// compressor and limiter modules reproduce the Web Audio reference algorithm,
// including the 6 ms look-ahead pre-delay (288 frames at 48 kHz) and the
// automatic makeup gain.
// ---------------------------------------------------------------------------

constexpr float kCompressorPiOverTwo = 1.57079632679489661923f;
constexpr float kCompressorMeteringReleaseTimeConstant = 0.325f;
constexpr float kCompressorPreDelaySeconds = 0.006f;
constexpr float kCompressorSatReleaseTime = 0.0025f;

struct DynamicsCompressorState {
    int channels = 1;
    float sampleRate = 48000.0f;
    float dbThreshold = -24.0f;
    float dbKnee = 0.0f;
    float ratio = 4.0f;
    float attackSeconds = 0.003f;
    float releaseSeconds = 0.1f;
    float linearThreshold = 0.0f;
    float slope = 0.0f;
    float dbKneeThreshold = 0.0f;
    float kneeThreshold = 0.0f;
    float dbYkneeThreshold = 0.0f;
    float knee = 0.0f;
    float linearPostGain = 1.0f;
    float attackFrames = 0.0f;
    float releaseFrames = 0.0f;
    float satReleaseFrames = 0.0f;
    float a = 0.0f, b = 0.0f, c = 0.0f, d = 0.0f, e = 0.0f;
    float meteringReleaseK = 0.0f;
    float detectorAverage = 0.0f;
    float compressorGain = 1.0f;
    float meteringGain = 1.0f;
    float dbMaxAttackCompressionDiff = -1.0f;
    int maxPreDelayFrames = 1024;
    int lastPreDelayFrames = 256;
    int preDelayReadIndex = 0;
    int preDelayWriteIndex = 256;
    std::vector<std::vector<float>> preDelayBuffers;

    float kneeCurve(float x, float k) const {
        if (x < linearThreshold) return x;
        return linearThreshold
            + (1.0f - std::exp(-k * (x - linearThreshold))) / k;
    }

    float saturate(float x, float k) const {
        if (x < kneeThreshold) return kneeCurve(x, k);
        const float dbX = linearToDecibels(x);
        const float dbY = dbYkneeThreshold + slope * (dbX - dbKneeThreshold);
        return decibelsToLinear(dbY);
    }

    static float linearToDecibels(float linear) {
        return 20.0f * std::log10(linear);
    }
    static float decibelsToLinear(float decibels) {
        return std::pow(10.0f, 0.05f * decibels);
    }

    float kAtSlope(float desiredSlope) const {
        const float dbX = dbThreshold + dbKnee;
        const float x = decibelsToLinear(dbX);
        float x2 = 1.0f;
        float dbX2 = 0.0f;
        if (!(x < linearThreshold)) {
            x2 = x * 1.001f;
            dbX2 = linearToDecibels(x2);
        }
        float minK = 0.1f;
        float maxK = 10000.0f;
        float k = 5.0f;
        float slopeValue = 1.0f;
        for (int iteration = 0; iteration < 15; ++iteration) {
            if (!(x < linearThreshold)) {
                const float dbY = linearToDecibels(kneeCurve(x, k));
                const float dbY2 = linearToDecibels(kneeCurve(x2, k));
                slopeValue = (dbY2 - dbY) / (dbX2 - dbX);
            }
            if (slopeValue < desiredSlope) maxK = k;
            else minK = k;
            k = std::sqrt(minK * maxK);
        }
        return k;
    }

    void updateStaticCurve() {
        linearThreshold = decibelsToLinear(dbThreshold);
        slope = 1.0f / ratio;
        const float k = kAtSlope(1.0f / ratio);
        dbKneeThreshold = dbThreshold + dbKnee;
        kneeThreshold = decibelsToLinear(dbKneeThreshold);
        dbYkneeThreshold = linearToDecibels(kneeCurve(kneeThreshold, k));
        knee = k;
    }

    void configure(int channelCount, float rate, float threshold, float kneeDb, float ratioValue,
        float attack, float release) {
        channels = channelCount;
        sampleRate = rate;
        dbThreshold = threshold;
        dbKnee = kneeDb;
        ratio = ratioValue;
        attackSeconds = attack;
        releaseSeconds = release;
        updateStaticCurve();
        linearPostGain = std::pow(1.0f / saturate(1.0f, knee), 0.6f);
        attackFrames = std::max(0.001f, attackSeconds) * sampleRate;
        releaseFrames = sampleRate * releaseSeconds;
        satReleaseFrames = kCompressorSatReleaseTime * sampleRate;
        // Chrome derives the four-point adaptive-release polynomial from the
        // fixed release-zone constants; keep the same coefficients.
        constexpr float releaseZone1 = 0.09f;
        constexpr float releaseZone2 = 0.16f;
        constexpr float releaseZone3 = 0.42f;
        constexpr float releaseZone4 = 0.98f;
        constexpr float aBase = 0.9999999999999998f * releaseZone1
            + 1.8432219684323923e-16f * releaseZone2 - 1.9373394351676423e-16f * releaseZone3
            + 8.824516011816245e-18f * releaseZone4;
        constexpr float bBase = -1.5788320352845888f * releaseZone1
            + 2.3305837032074286f * releaseZone2 - 0.9141194204840429f * releaseZone3
            + 0.1623677525612032f * releaseZone4;
        constexpr float cBase = 0.5334142869106424f * releaseZone1
            - 1.272736789213631f * releaseZone2 + 0.9258856042207512f * releaseZone3
            - 0.18656310191776226f * releaseZone4;
        constexpr float dBase = 0.08783463138207234f * releaseZone1
            - 0.1694162967925622f * releaseZone2 + 0.08588057951595272f * releaseZone3
            - 0.00429891410546283f * releaseZone4;
        constexpr float eBase = -0.042416883008123074f * releaseZone1
            + 0.1115693827987602f * releaseZone2 - 0.09764676325265872f * releaseZone3
            + 0.028494263462021576f * releaseZone4;
        a = releaseFrames * aBase;
        b = releaseFrames * bBase;
        c = releaseFrames * cBase;
        d = releaseFrames * dBase;
        e = releaseFrames * eBase;
        meteringReleaseK = static_cast<float>(1.0 - std::exp(-1.0
            / (static_cast<double>(sampleRate) * static_cast<double>(kCompressorMeteringReleaseTimeConstant))));
        reset();
    }

    void reset() {
        detectorAverage = 0.0f;
        compressorGain = 1.0f;
        meteringGain = 1.0f;
        preDelayBuffers.assign(static_cast<size_t>(channels), std::vector<float>(
            static_cast<size_t>(maxPreDelayFrames), 0.0f));
        preDelayReadIndex = 0;
        preDelayWriteIndex = 256;
        lastPreDelayFrames = 256;
        dbMaxAttackCompressionDiff = -1.0f;
        setPreDelayFrames(static_cast<int>(kCompressorPreDelaySeconds * sampleRate));
    }

    void setPreDelayFrames(int frames) {
        if (frames > maxPreDelayFrames - 1) frames = maxPreDelayFrames - 1;
        if (lastPreDelayFrames == frames) return;
        lastPreDelayFrames = frames;
        for (auto& buffer : preDelayBuffers) std::fill(buffer.begin(), buffer.end(), 0.0f);
        preDelayReadIndex = 0;
        preDelayWriteIndex = frames;
    }

    void copyState(const DynamicsCompressorState& source) {
        if (preDelayBuffers.size() != source.preDelayBuffers.size()) return;
        for (size_t channel = 0; channel < preDelayBuffers.size(); ++channel)
            preDelayBuffers[channel] = source.preDelayBuffers[channel];
        preDelayReadIndex = source.preDelayReadIndex;
        preDelayWriteIndex = source.preDelayWriteIndex;
        lastPreDelayFrames = source.lastPreDelayFrames;
        detectorAverage = source.detectorAverage;
        compressorGain = source.compressorGain;
        meteringGain = source.meteringGain;
        dbMaxAttackCompressionDiff = source.dbMaxAttackCompressionDiff;
    }

    void process(const float* input, int frames, float* output) {
        const int channelCount = channels;
        const float sampleRateValue = sampleRate;
        const float linearPostGainValue = linearPostGain;
        const float attackFramesValue = attackFrames;
        const float satReleaseFramesValue = satReleaseFrames;
        const float aValue = a, bValue = b, cValue = c, dValue = d, eValue = e;
        const int maxFramesMask = maxPreDelayFrames - 1;
        setPreDelayFrames(static_cast<int>(kCompressorPreDelaySeconds * sampleRateValue));
        constexpr int kNumberOfDivisionFrames = 32;
        int frameIndex = 0;
        while (frameIndex < frames) {
            detectorAverage = ensureFinite(detectorAverage);
            const float desiredGain = detectorAverage;
            const float scaledDesiredGain = std::asin(desiredGain) / kCompressorPiOverTwo;
            float envelopeRate = 0.0f;
            const bool isReleasing = scaledDesiredGain > compressorGain;
            float dbCompressionDiff = 0.0f;
            if (scaledDesiredGain == 0.0f) {
                dbCompressionDiff = isReleasing ? -1.0f : 1.0f;
            } else {
                dbCompressionDiff = linearToDecibels(compressorGain / scaledDesiredGain);
            }
            if (isReleasing) {
                dbMaxAttackCompressionDiff = -1.0f;
                dbCompressionDiff = ensureFiniteSigned(dbCompressionDiff, -1.0f);
                float x = dbCompressionDiff;
                x = std::min(0.0f, std::max(-12.0f, x));
                x = 0.25f * (x + 12.0f);
                const float x2 = x * x;
                const float x3 = x2 * x;
                const float x4 = x2 * x2;
                const float calcReleaseFrames = aValue + bValue * x + cValue * x2 + dValue * x3 + eValue * x4;
                constexpr float kDbSpacing = 5.0f;
                const float dbPerFrame = kDbSpacing / calcReleaseFrames;
                envelopeRate = decibelsToLinear(dbPerFrame);
            } else {
                dbCompressionDiff = ensureFiniteSigned(dbCompressionDiff, 1.0f);
                if (dbMaxAttackCompressionDiff == -1.0f
                    || dbMaxAttackCompressionDiff < dbCompressionDiff) {
                    dbMaxAttackCompressionDiff = dbCompressionDiff;
                }
                const float dbEffAttenDiff = std::max(0.5f, dbMaxAttackCompressionDiff);
                const float x = 0.25f / dbEffAttenDiff;
                envelopeRate = 1.0f - std::pow(x, 1.0f / attackFramesValue);
            }
            int preDelayRead = preDelayReadIndex;
            int preDelayWrite = preDelayWriteIndex;
            float detector = detectorAverage;
            float gain = compressorGain;
            const int loopFrames = std::min(kNumberOfDivisionFrames, frames - frameIndex);
            for (int divisionFrame = 0; divisionFrame < loopFrames; ++divisionFrame) {
                float compressorInput = 0.0f;
                for (int channel = 0; channel < channelCount; ++channel) {
                    const float undelayedSource = input[static_cast<size_t>(frameIndex) * channelCount + channel];
                    preDelayBuffers[static_cast<size_t>(channel)][static_cast<size_t>(preDelayWrite)] = undelayedSource;
                    const float absolute = undelayedSource > 0.0f ? undelayedSource : -undelayedSource;
                    if (compressorInput < absolute) compressorInput = absolute;
                }
                const float scaledInput = compressorInput;
                const float absInput = scaledInput > 0.0f ? scaledInput : -scaledInput;
                const float shapedInput = saturate(absInput, knee);
                const float attenuation = absInput <= 0.0001f ? 1.0f : shapedInput / absInput;
                const float dbAttenuation = std::max(2.0f, -linearToDecibels(attenuation));
                const float dbPerFrame = dbAttenuation / satReleaseFramesValue;
                const float satReleaseRate = decibelsToLinear(dbPerFrame) - 1.0f;
                const bool isRelease = attenuation > detector;
                const float rate = isRelease ? satReleaseRate : 1.0f;
                detector += (attenuation - detector) * rate;
                detector = std::min(1.0f, detector);
                detector = ensureFinite(detector);
                if (envelopeRate < 1.0f) {
                    gain += (scaledDesiredGain - gain) * envelopeRate;
                } else {
                    gain *= envelopeRate;
                    gain = std::min(1.0f, gain);
                }
                const float postWarpGain = static_cast<float>(
                    std::sin(static_cast<double>(kCompressorPiOverTwo * gain)));
                const float totalGain = linearPostGainValue * postWarpGain;
                const float dbRealGain = linearToDecibels(postWarpGain);
                if (dbRealGain < meteringGain) {
                    meteringGain = dbRealGain;
                } else {
                    meteringGain += (dbRealGain - meteringGain) * meteringReleaseK;
                }
                for (int channel = 0; channel < channelCount; ++channel) {
                    output[static_cast<size_t>(frameIndex) * channelCount + channel] =
                        preDelayBuffers[static_cast<size_t>(channel)][static_cast<size_t>(preDelayRead)]
                        * totalGain;
                }
                ++frameIndex;
                preDelayRead = (preDelayRead + 1) & maxFramesMask;
                preDelayWrite = (preDelayWrite + 1) & maxFramesMask;
            }
            preDelayReadIndex = preDelayRead;
            preDelayWriteIndex = preDelayWrite;
            detectorAverage = flushDenormal(detector);
            compressorGain = flushDenormal(gain);
        }
    }

    static float ensureFiniteSigned(float value, float fallback) {
        return std::isfinite(value) ? value : fallback;
    }
    static float ensureFinite(float value) {
        return std::isfinite(value) ? value : 1.0f;
    }
    static float flushDenormal(float value) {
        return std::fabs(value) < 1.0e-30f ? 0.0f : value;
    }
};

// ---------------------------------------------------------------------------
// Module kinds.
// ---------------------------------------------------------------------------

enum class Kind {
    Sine,
    Triangle,
    Square,
    Sawtooth,
    Fm,
    WhiteNoise,
    PinkNoise,
    NoiseBurst,
    SamplePlayer,
    Gain,
    Pan,
    Mixer,
    Gate,
    Lfo,
    EventSource,
    Lowpass,
    Highpass,
    Bandpass,
    Notch,
    ParametricEq,
    Distortion,
    Saturation,
    Delay,
    Reverb,
    ModalResonator,
    Compressor,
    Limiter,
    Unsupported,
};

struct ModuleInfo {
    Kind kind = Kind::Unsupported;
    int version = 100;
    bool supported = false;
};

bool startsWith(const std::string& text, const char* prefix) {
    return text.compare(0, std::strlen(prefix), prefix) == 0;
}

bool describeModule(const std::string& moduleId, const std::string& version, ModuleInfo& info, std::string& error) {
    if (!startsWith(moduleId, "anae.") || startsWith(moduleId, "anae.subgraph.")) {
        error = "moduleId " + moduleId + " is not an expanded anae module";
        return false;
    }
    int versionNumber = -1;
    if (version == "0.1.0") versionNumber = 100;
    else if (version == "0.2.0") versionNumber = 200;
    info.version = versionNumber;

    struct Entry { const char* id; Kind kind; int version; };
    static const Entry entries[] = {
        {"anae.sine", Kind::Sine, 100},
        {"anae.triangle", Kind::Triangle, 100},
        {"anae.square", Kind::Square, 100},
        {"anae.sawtooth", Kind::Sawtooth, 100},
        {"anae.fm", Kind::Fm, 100},
        {"anae.white-noise", Kind::WhiteNoise, 100},
        {"anae.pink-noise", Kind::PinkNoise, 100},
        {"anae.noise-burst", Kind::NoiseBurst, 100},
        {"anae.sample-player", Kind::SamplePlayer, 100},
        {"anae.sample-player", Kind::SamplePlayer, 200},
        {"anae.gain", Kind::Gain, 100},
        {"anae.pan", Kind::Pan, 100},
        {"anae.mixer", Kind::Mixer, 100},
        {"anae.gate", Kind::Gate, 100},
        {"anae.lfo", Kind::Lfo, 100},
        {"anae.event-source", Kind::EventSource, 100},
        {"anae.lowpass", Kind::Lowpass, 100},
        {"anae.highpass", Kind::Highpass, 100},
        {"anae.bandpass", Kind::Bandpass, 100},
        {"anae.notch", Kind::Notch, 100},
        {"anae.parametric-eq", Kind::ParametricEq, 100},
        {"anae.distortion", Kind::Distortion, 100},
        {"anae.saturation", Kind::Saturation, 100},
        {"anae.delay", Kind::Delay, 100},
        {"anae.reverb", Kind::Reverb, 100},
        {"anae.modal-resonator", Kind::ModalResonator, 100},
        {"anae.compressor", Kind::Compressor, 100},
        {"anae.limiter", Kind::Limiter, 100},
    };
    for (const Entry& entry : entries) {
        if (moduleId == entry.id && versionNumber == entry.version) {
            info.kind = entry.kind;
            info.supported = true;
            return true;
        }
    }
    error = "UNKNOWN_MODULE: " + moduleId + "@" + version + " is not a known renderer module";
    return false;
}

bool isAudioSourceKind(Kind kind) {
    switch (kind) {
        case Kind::Sine:
        case Kind::Triangle:
        case Kind::Square:
        case Kind::Sawtooth:
        case Kind::Fm:
        case Kind::WhiteNoise:
        case Kind::PinkNoise:
        case Kind::NoiseBurst:
        case Kind::SamplePlayer:
        case Kind::Lfo:
            return true;
        default:
            return false;
    }
}

bool isPassThroughKind(Kind kind) {
    switch (kind) {
        case Kind::Lowpass:
        case Kind::Highpass:
        case Kind::Bandpass:
        case Kind::Notch:
        case Kind::ParametricEq:
        case Kind::Distortion:
        case Kind::Saturation:
        case Kind::Delay:
        case Kind::Gate:
        case Kind::Gain:
        case Kind::Pan:
        case Kind::Reverb:
        case Kind::ModalResonator:
        case Kind::Compressor:
        case Kind::Limiter:
            return true;
        default:
            return false;
    }
}

// ---------------------------------------------------------------------------
// Plan value types.
// ---------------------------------------------------------------------------

struct Asset {
    long long handle = 0;
    int sampleRate = 0;
    int channels = 1;
    long long frames = 0;
    std::vector<float> pcm;  // interleaved float32
};

struct SampleVoice {
    long long startFrame = 0;
    long long stopFrame = 0;
};

struct GateEvent {
    long long frame = 0;
    bool open = false;
};

struct EventSourceInfo {
    std::vector<double> times;
    std::vector<unsigned> sequences;
};

struct NodeSpec {
    std::string id;
    std::string moduleId;
    std::string version;
    Kind kind = Kind::Unsupported;
    int versionNumber = 100;
    std::map<std::string, double> parameters;
    std::map<std::string, std::vector<std::pair<double, double>>> envelopes;

    bool needed = false;
    int outputChannels = 0;  // 0 = no audio output
    int inputChannels = 0;   // resolved audio input channel count
    std::map<std::string, std::vector<int>> incoming;

    int assetIndex = -1;
    EventSourceInfo events;
    std::vector<GateEvent> gateEvents;
    std::vector<SampleVoice> sampleVoices;
    bool sampleLoop = false;
};

struct ConnectionSpec {
    std::string id;
    std::string fromNodeId;
    std::string fromPort;
    std::string toNodeId;
    std::string toPort;
    int from = -1;
    int to = -1;
};

// ---------------------------------------------------------------------------
// Custom nodes.
// ---------------------------------------------------------------------------

// NOTE: BaseNode must be non-polymorphic so that `ma_node_base base` stays at
// offset 0. miniaudio passes the address of `base` back to the process callback
// and the callback reinterpret_casts it to the concrete node type.
struct BaseNode {
    ma_node_base base{};
};

struct NodeHolder {
    BaseNode* node = nullptr;
    void (*destroy)(BaseNode*) = nullptr;
};

struct OscNode : BaseNode {
    int wave = 0;
    double sampleRate = 48000.0;
    double invSampleRate = 1.0 / 48000.0;
    double localFrame = 0.0;
    double phase = 0.0;  // analytic sine only
    // Triangle/square/sawtooth render from Blink's band-limited periodic-wave
    // tables: `tables` is the shared, control-side generated table set and
    // `virtualReadIndex` is the double table position in [0, size).
    const anae::periodic::TableSet* tables = nullptr;
    double virtualReadIndex = 0.0;
    bool hasFrequencyEnvelope = false;
    Automation frequency;
};

struct FmNode : BaseNode {
    double sampleRate = 48000.0;
    double invSampleRate = 1.0 / 48000.0;
    double localFrame = 0.0;
    double carrierPhase = 0.0;
    double modPhase = 0.0;
    double ratio = 2.0;
    double depth = 2.0;
    Automation frequency;
};

struct NoiseNode : BaseNode {
    int color = 0;  // 0 white, 1 pink, 2 burst
    double sampleRate = 48000.0;
    long long length = 0;
    long long burstFrames = 0;
    long long index = 0;
    RandomSequence rng{0};
    double b0 = 0.0, b1 = 0.0, b2 = 0.0, b3 = 0.0, b4 = 0.0, b5 = 0.0, b6 = 0.0;
};

struct SampleNode : BaseNode {
    const float* pcm = nullptr;
    int assetChannels = 1;
    long long assetFrames = 0;
    double ratio = 1.0;
    bool loop = false;
    std::vector<SampleVoice> voices;
    size_t nextVoice = 0;
    int activeVoice = -1;
    long long localFrame = 0;
};

struct GainNode : BaseNode {
    int channels = 1;
    double sampleRate = 48000.0;
    double invSampleRate = 1.0 / 48000.0;
    double localFrame = 0.0;
    bool modulation = false;
    double modulationBase = 1.0;
    Automation level;
};

struct PanNode : BaseNode {
    int channels = 1;
    double pan = 0.0;
};

struct MixerNode : BaseNode {
    int channels = 1;
    int inputCount = 0;
    std::vector<int> inputChannels;
};

struct GateNode : BaseNode {
    int channels = 1;
    double invSampleRate = 1.0 / 48000.0;
    long long localFrame = 0;
    bool open = false;
    std::vector<GateEvent> events;
    size_t nextEvent = 0;
};

struct LfoNode : BaseNode {
    double sampleRate = 48000.0;
    double invSampleRate = 1.0 / 48000.0;
    double localFrame = 0.0;
    double phase = 0.0;
    double rate = 4.0;
    double depth = 0.5;
};

struct FilterNode : BaseNode {
    int type = 0;  // 0 lowpass, 1 highpass, 2 bandpass, 3 notch, 4 peaking
    int channels = 1;
    double sampleRate = 48000.0;
    double invSampleRate = 1.0 / 48000.0;
    double localFrame = 0.0;
    bool hasFrequencyEnvelope = false;
    bool hasQEnvelope = false;
    bool hasGainEnvelope = false;
    Automation frequency;
    Automation q;
    Automation gainDb;
    double b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0;
    std::array<double, 2> x1{0.0, 0.0};
    std::array<double, 2> x2{0.0, 0.0};
    std::array<double, 2> y1{0.0, 0.0};
    std::array<double, 2> y2{0.0, 0.0};
};

// WaveShaper with oversample = "4x": two cascaded 2x up-samplers, the
// 4096-point curve at the 4x rate, two cascaded 2x down-samplers (Blink
// wave_shaper_handler.cc; see blink_oversampling.h). Each channel owns its own
// resampler state, exactly like Chrome's per-channel WaveShaperKernel. The work
// buffers are sized for the plan's block size on the control side, so the
// render path never allocates.
struct DriveNode : BaseNode {
    int channels = 1;
    int blockFrames = 128;
    std::array<float, 4096> curve{};
    std::vector<anae::oversampling::DriveChainState> chains;  // one per channel
    std::vector<float> stage0;  // blockFrames at 1x (also the output scratch)
    std::vector<float> stage1;  // 2 * blockFrames at 2x
    std::vector<float> stage2;  // 4 * blockFrames at 4x (curve applied in place)
    std::vector<float> stage3;  // 2 * blockFrames back at 2x
    std::vector<float> work;    // 127 + 4 * blockFrames convolution history
};

// M2.5-05e: `anae.delay@0.1.0` declares timeMs 10-1000 ms
// (packages/sdk/src/builtin-modules.ts). The delay line is allocated once, on the
// control side in `create`, for the longest legal time of this module version -
// not for the tap of the prepared plan. A later compatible `swap` may lengthen
// the time, and the old plan must still be able to hand over every input sample
// the new tap can address: with a fixed maximum capacity the old ring already
// stored them, so the replacement inherits its full history. `swap` copies the
// ring on the control side; the render callback only reads prepared storage.
constexpr double kDelayMaxTimeMs = 1000.0;

struct DelayNode : BaseNode {
    int channels = 1;
    // Chrome's DelayNode keeps its delay time in seconds and reads the delay
    // line with linear interpolation, so a parameter such as 10.0078125 ms
    // (480.375 frames at 48 kHz) is audibly different from 10 ms (480 frames).
    // The taps are therefore fractional frames, not rounded integers.
    double delayFrames = 0.0;
    // Chrome puts one render quantum of latency into the feedback path of a
    // DelayNode that is part of a cycle and clamps delayTime to at least one
    // quantum inside the cycle. The Web Audio reference renderer compensates by
    // setting delayTime = time - oneQuantum when feedback > 0, so the first wet
    // tap lands at time - quantum while the echo train repeats at time. Keep
    // both taps explicit: `wetDelayFrames` for the audible (wet) read and
    // `loopDelayFrames` for the feedback re-entry. Both stay fractional.
    double wetDelayFrames = 0.0;
    double loopDelayFrames = 0.0;
    // Ring capacity. Sized from `kDelayMaxTimeMs`, not from this plan's tap, so
    // a lengthening swap finds the whole history it needs in the inherited ring.
    int maxDelayFrames = 1;
    float feedback = 0.0f;
    float wet = 0.0f;
    std::vector<std::vector<float>> lines;
    int writeIndex = 0;
};

struct ConvolverNode : BaseNode {
    int channels = 1;
    int mode = 0;  // 0 reverb (wet/dry mix), 1 modal resonator (gain)
    float wet = 0.0f;
    float gain = 1.0f;
    ConvolverBank bank;
};

struct CompressorNode : BaseNode {
    int channels = 1;
    float threshold = -24.0f;
    float ratio = 4.0f;
    DynamicsCompressorState compressor;
};

struct LimiterNode : BaseNode {
    int channels = 1;
    float ceilingDb = -1.0f;
    float ceilingLinear = 1.0f;
    std::array<float, 4096> curve{};
    DynamicsCompressorState compressor;
    std::vector<float> compressed;  // preallocated compressor output (blockFrames*channels)
};

struct SplitNode : BaseNode {
    int channels = 1;
    int outputs = 1;
};

struct ConvertNode : BaseNode {
    int inputChannels = 1;
    int outputChannels = 1;
};

// ---- process callbacks ---------------------------------------------------

// ClampFrequency() in oscillator_handler.cc: NaN -> +nyquist, otherwise clamp
// to the AudioParam nominal range [-nyquist, +nyquist].
float clampFrequency(float frequency, float nyquist) {
    if (std::isnan(frequency)) return nyquist;
    if (frequency < -nyquist) return -nyquist;
    if (frequency > nyquist) return nyquist;
    return frequency;
}

void processOsc(ma_node* node, const float**, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<OscNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    float* out = outputs[0];
    const double sampleRate = state.sampleRate;
    const double invSampleRate = state.invSampleRate;
    const double nyquist = sampleRate * 0.5;
    const anae::periodic::TableSet* tables = state.wave == 0 ? nullptr : state.tables;
    if (tables == nullptr) {
        // Analytic sine (anae.sine@0.1.0 keeps its delivered behaviour). The
        // reference OscillatorNode sine is a wavetable, but the frozen tolerance
        // for that plan already covers this difference (max 1 LSB).
        for (ma_uint32 i = 0; i < frames; ++i) {
            const long long frame = static_cast<long long>(state.localFrame) + static_cast<long long>(i);
            double frequency = state.frequency.eval(frame);
            if (!(frequency > 0.0)) frequency = 0.0;
            if (frequency > nyquist) frequency = nyquist;
            const double phase = state.phase;
            const double increment = frequency * invSampleRate;
            out[i] = static_cast<float>(std::sin(2.0 * kPi * phase));
            double nextPhase = phase + increment;
            nextPhase -= std::floor(nextPhase);
            state.phase = nextPhase;
        }
        state.localFrame += static_cast<double>(frames);
        return;
    }

    // Blink OscillatorHandler: the AudioParam value is clamped to
    // [-nyquist, +nyquist], scaled to table samples by rateScale, and the table
    // position is kept as a double virtual read index in [0, size). A static
    // frequency (no scheduled envelope) uses the K-rate path, which resolves the
    // table pair once per render call; an envelope uses the a-rate path, which
    // resolves it per sample.
    const float nyquistFloat = static_cast<float>(nyquist);
    const float sizeFloat = static_cast<float>(tables->size);
    const double invSize = 1.0 / static_cast<double>(tables->size);
    const bool perSample = state.hasFrequencyEnvelope;
    anae::periodic::WaveData waveData;
    float increment = 0.0f;
    if (!perSample) {
        const float frequency = clampFrequency(
            static_cast<float>(state.frequency.eval(static_cast<long long>(state.localFrame))), nyquistFloat);
        waveData = anae::periodic::waveDataForFrequency(*tables, frequency);
        increment = frequency * tables->rateScale;
    }
    for (ma_uint32 i = 0; i < frames; ++i) {
        if (perSample) {
            const long long frame = static_cast<long long>(state.localFrame) + static_cast<long long>(i);
            const float frequency = clampFrequency(static_cast<float>(state.frequency.eval(frame)), nyquistFloat);
            waveData = anae::periodic::waveDataForFrequency(*tables, frequency);
            increment = frequency * tables->rateScale;
        }
        double virtualReadIndex = state.virtualReadIndex;
        out[i] = anae::periodic::lookup(*tables, virtualReadIndex, increment, waveData);
        virtualReadIndex += static_cast<double>(increment);
        virtualReadIndex -= std::floor(virtualReadIndex * invSize) * sizeFloat;
        state.virtualReadIndex = virtualReadIndex;
    }
    state.localFrame += static_cast<double>(frames);
}

void processFm(ma_node* node, const float**, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<FmNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    float* out = outputs[0];
    const double sampleRate = state.sampleRate;
    const double invSampleRate = state.invSampleRate;
    const double nyquist = sampleRate * 0.5;
    for (ma_uint32 i = 0; i < frames; ++i) {
        const long long frame = static_cast<long long>(state.localFrame) + static_cast<long long>(i);
        double carrierFrequency = state.frequency.eval(frame);
        if (!(carrierFrequency > 0.0)) carrierFrequency = 0.0;
        if (carrierFrequency > nyquist) carrierFrequency = nyquist;
        double modulatorFrequency = carrierFrequency * state.ratio;
        if (modulatorFrequency > nyquist) modulatorFrequency = nyquist;
        double modulation = 0.0;
        if (state.depth != 0.0) modulation = std::sin(2.0 * kPi * state.modPhase);
        double instantaneous = carrierFrequency + state.depth * state.ratio * carrierFrequency * modulation;
        // Blink's OscillatorNode.frequency AudioParam has the nominal range
        // [-sampleRate/2, +sampleRate/2] (oscillator_node.cc), so a negative
        // instantaneous frequency is legal and integrates the phase backwards.
        // The 05a/05b engine clamped this to [0, nyquist], which froze the
        // carrier phase for the 41.92% negative-frequency samples of the frozen
        // fm plan (correlation 7.7e-05 against the reference). Clamp
        // symmetrically instead; the wrap below already handles negative steps.
        if (std::isnan(instantaneous)) instantaneous = nyquist;
        else if (instantaneous < -nyquist) instantaneous = -nyquist;
        else if (instantaneous > nyquist) instantaneous = nyquist;
        out[i] = static_cast<float>(std::sin(2.0 * kPi * state.carrierPhase));
        double nextCarrier = state.carrierPhase + instantaneous * invSampleRate;
        nextCarrier -= std::floor(nextCarrier);
        state.carrierPhase = nextCarrier;
        double nextMod = state.modPhase + modulatorFrequency * invSampleRate;
        nextMod -= std::floor(nextMod);
        state.modPhase = nextMod;
    }
    state.localFrame += static_cast<double>(frames);
}

void processNoise(ma_node* node, const float**, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<NoiseNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    float* out = outputs[0];
    for (ma_uint32 i = 0; i < frames; ++i) {
        float value = 0.0f;
        if (state.index < state.length) {
            const double white = state.rng.next() * 2.0 - 1.0;
            if (state.color == 0) {
                value = static_cast<float>(white * 0.25);
            } else if (state.color == 1) {
                state.b0 = 0.99886 * state.b0 + white * 0.0555179;
                state.b1 = 0.99332 * state.b1 + white * 0.0750759;
                state.b2 = 0.96900 * state.b2 + white * 0.1538520;
                state.b3 = 0.86650 * state.b3 + white * 0.3104856;
                state.b4 = 0.55000 * state.b4 + white * 0.5329522;
                state.b5 = -0.7616 * state.b5 - white * 0.0168980;
                value = static_cast<float>((state.b0 + state.b1 + state.b2 + state.b3 + state.b4 + state.b5
                    + state.b6 + white * 0.5362) * 0.05);
                state.b6 = white * 0.115926;
            } else {
                const double denominator = static_cast<double>(state.burstFrames > 1 ? state.burstFrames - 1 : 1);
                const double envelope = 1.0 - static_cast<double>(state.index) / denominator;
                const double amplitude = 0.7 * envelope * envelope;
                value = static_cast<float>(white * amplitude);
            }
            ++state.index;
        }
        out[i] = value;
    }
}

void processSample(ma_node* node, const float**, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<SampleNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    float* out = outputs[0];
    const int channels = state.assetChannels;
    const long long total = state.assetFrames;
    for (ma_uint32 i = 0; i < frames; ++i) {
        const long long frame = state.localFrame + static_cast<long long>(i);
        while (state.nextVoice < state.voices.size()
            && frame >= state.voices[state.nextVoice].startFrame) {
            state.activeVoice = static_cast<int>(state.nextVoice);
            ++state.nextVoice;
        }
        float value[2] = {0.0f, 0.0f};
        if (state.activeVoice >= 0) {
            const SampleVoice& voice = state.voices[static_cast<size_t>(state.activeVoice)];
            if (frame >= voice.startFrame && frame < voice.stopFrame) {
                double position = static_cast<double>(frame - voice.startFrame) * state.ratio;
                if (state.loop && total > 0) position = std::fmod(position, static_cast<double>(total));
                if (position < static_cast<double>(total)) {
                    long long index0 = static_cast<long long>(position);
                    const double fraction = position - static_cast<double>(index0);
                    long long index1 = index0 + 1;
                    if (index1 >= total) index1 = state.loop ? 0 : index0;
                    for (int channel = 0; channel < channels; ++channel) {
                        const double a = state.pcm[index0 * channels + channel];
                        const double b = state.pcm[index1 * channels + channel];
                        value[channel] = static_cast<float>(a + (b - a) * fraction);
                    }
                }
            }
        }
        for (int channel = 0; channel < channels; ++channel) out[i * channels + channel] = value[channel];
    }
    state.localFrame += static_cast<long long>(frames);
}

void processGain(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<GainNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const int channels = state.channels;
    const float* audio = inputs[0];
    const float* control = state.modulation ? inputs[1] : nullptr;
    float* out = outputs[0];
    for (ma_uint32 i = 0; i < frames; ++i) {
        const long long frame = static_cast<long long>(state.localFrame) + static_cast<long long>(i);
        const float level = static_cast<float>(state.level.eval(frame));
        const float factor = state.modulation
            ? static_cast<float>(state.modulationBase + static_cast<double>(control[i]))
            : 1.0f;
        if (channels == 1) {
            out[i] = audio[i] * level * factor;
        } else {
            out[i * 2] = audio[i * 2] * level * factor;
            out[i * 2 + 1] = audio[i * 2 + 1] * level * factor;
        }
    }
    state.localFrame += static_cast<double>(frames);
}

void processPan(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<PanNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const float* in = inputs[0];
    float* out = outputs[0];
    const double pan = state.pan;
    if (state.channels == 1) {
        const double x = (pan + 1.0) * kPi * 0.25;
        const float left = static_cast<float>(std::cos(x));
        const float right = static_cast<float>(std::sin(x));
        for (ma_uint32 i = 0; i < frames; ++i) {
            out[i * 2] = in[i] * left;
            out[i * 2 + 1] = in[i] * right;
        }
    } else {
        if (pan <= 0.0) {
            const double x = (pan + 1.0) * kPi * 0.5;
            const float c = static_cast<float>(std::cos(x));
            const float s = static_cast<float>(std::sin(x));
            for (ma_uint32 i = 0; i < frames; ++i) {
                const float l = in[i * 2];
                const float r = in[i * 2 + 1];
                out[i * 2] = l + r * c;
                out[i * 2 + 1] = r * s;
            }
        } else {
            const double x = pan * kPi * 0.5;
            const float c = static_cast<float>(std::cos(x));
            const float s = static_cast<float>(std::sin(x));
            for (ma_uint32 i = 0; i < frames; ++i) {
                const float l = in[i * 2];
                const float r = in[i * 2 + 1];
                out[i * 2] = l * c;
                out[i * 2 + 1] = r + l * s;
            }
        }
    }
}

void processMixer(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<MixerNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const int outputChannels = state.channels;
    float* out = outputs[0];
    for (ma_uint32 i = 0; i < frames; ++i) {
        if (outputChannels == 1) out[i] = 0.0f;
        else { out[i * 2] = 0.0f; out[i * 2 + 1] = 0.0f; }
    }
    for (int bus = 0; bus < state.inputCount; ++bus) {
        const float* in = inputs[bus];
        if (state.inputChannels[static_cast<size_t>(bus)] == 1) {
            if (outputChannels == 1) {
                for (ma_uint32 i = 0; i < frames; ++i) out[i] += in[i];
            } else {
                for (ma_uint32 i = 0; i < frames; ++i) {
                    const float value = in[i];
                    out[i * 2] += value;
                    out[i * 2 + 1] += value;
                }
            }
        } else if (outputChannels == 2) {
            for (ma_uint32 i = 0; i < frames; ++i) {
                out[i * 2] += in[i * 2];
                out[i * 2 + 1] += in[i * 2 + 1];
            }
        } else {
            for (ma_uint32 i = 0; i < frames; ++i) out[i] += 0.5f * (in[i * 2] + in[i * 2 + 1]);
        }
    }
}

void processGate(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<GateNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const float* in = inputs[0];
    float* out = outputs[0];
    const int channels = state.channels;
    for (ma_uint32 i = 0; i < frames; ++i) {
        const long long frame = state.localFrame + static_cast<long long>(i);
        while (state.nextEvent < state.events.size() && state.events[state.nextEvent].frame <= frame) {
            state.open = state.events[state.nextEvent].open;
            ++state.nextEvent;
        }
        const float gain = state.open ? 1.0f : 0.0f;
        if (channels == 1) {
            out[i] = in[i] * gain;
        } else {
            out[i * 2] = in[i * 2] * gain;
            out[i * 2 + 1] = in[i * 2 + 1] * gain;
        }
    }
    state.localFrame += static_cast<long long>(frames);
}

void processLfo(ma_node* node, const float**, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<LfoNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    float* out = outputs[0];
    const double increment = state.rate * state.invSampleRate;
    const double scale = state.depth * 0.5;
    for (ma_uint32 i = 0; i < frames; ++i) {
        out[i] = static_cast<float>(scale * std::sin(2.0 * kPi * state.phase));
        double next = state.phase + increment;
        next -= std::floor(next);
        state.phase = next;
    }
    state.localFrame += static_cast<double>(frames);
}

void computeBiquad(int type, double sampleRate, double frequency, double q, double gainDb,
    double& b0, double& b1, double& b2, double& a1, double& a2) {
    if (frequency < 0.0) frequency = 0.0;
    if (frequency > sampleRate * 0.5) frequency = sampleRate * 0.5;
    const double w0 = 2.0 * kPi * frequency / sampleRate;
    const double cosW = std::cos(w0);
    const double sinW = std::sin(w0);
    double alpha = 0.0;
    double b0n = 0.0, b1n = 0.0, b2n = 0.0;
    double a0n = 1.0, a1n = 0.0, a2n = 0.0;
    switch (type) {
        case 0: {
            const double qLinear = std::pow(10.0, std::max(0.0, q) / 20.0);
            alpha = sinW / (2.0 * qLinear);
            b0n = (1.0 - cosW) * 0.5;
            b1n = 1.0 - cosW;
            b2n = b0n;
            a0n = 1.0 + alpha;
            a1n = -2.0 * cosW;
            a2n = 1.0 - alpha;
            break;
        }
        case 1: {
            const double qLinear = std::pow(10.0, std::max(0.0, q) / 20.0);
            alpha = sinW / (2.0 * qLinear);
            b0n = (1.0 + cosW) * 0.5;
            b1n = -(1.0 + cosW);
            b2n = b0n;
            a0n = 1.0 + alpha;
            a1n = -2.0 * cosW;
            a2n = 1.0 - alpha;
            break;
        }
        case 2: {
            const double qLinear = std::max(1.0e-4, q);
            alpha = sinW / (2.0 * qLinear);
            b0n = alpha;
            b1n = 0.0;
            b2n = -alpha;
            a0n = 1.0 + alpha;
            a1n = -2.0 * cosW;
            a2n = 1.0 - alpha;
            break;
        }
        case 3: {
            const double qLinear = std::max(1.0e-4, q);
            alpha = sinW / (2.0 * qLinear);
            b0n = 1.0;
            b1n = -2.0 * cosW;
            b2n = 1.0;
            a0n = 1.0 + alpha;
            a1n = -2.0 * cosW;
            a2n = 1.0 - alpha;
            break;
        }
        default: {
            const double qLinear = std::max(1.0e-4, q);
            const double amplitude = std::pow(10.0, gainDb / 40.0);
            alpha = sinW / (2.0 * qLinear);
            b0n = 1.0 + alpha * amplitude;
            b1n = -2.0 * cosW;
            b2n = 1.0 - alpha * amplitude;
            a0n = 1.0 + alpha / amplitude;
            a1n = -2.0 * cosW;
            a2n = 1.0 - alpha / amplitude;
            break;
        }
    }
    b0 = b0n / a0n;
    b1 = b1n / a0n;
    b2 = b2n / a0n;
    a1 = a1n / a0n;
    a2 = a2n / a0n;
}

void processFilter(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<FilterNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const float* in = inputs[0];
    float* out = outputs[0];
    const int channels = state.channels;
    const bool dynamic = state.hasFrequencyEnvelope || state.hasQEnvelope || state.hasGainEnvelope;
    for (ma_uint32 i = 0; i < frames; ++i) {
        if (dynamic) {
            const long long frame = static_cast<long long>(state.localFrame) + static_cast<long long>(i);
            computeBiquad(state.type, state.sampleRate, state.frequency.eval(frame), state.q.eval(frame),
                state.gainDb.eval(frame), state.b0, state.b1, state.b2, state.a1, state.a2);
        }
        for (int channel = 0; channel < channels; ++channel) {
            const double x = in[i * channels + channel];
            const double y = state.b0 * x + state.b1 * state.x1[channel] + state.b2 * state.x2[channel]
                - state.a1 * state.y1[channel] - state.a2 * state.y2[channel];
            state.x2[channel] = state.x1[channel];
            state.x1[channel] = x;
            state.y2[channel] = state.y1[channel];
            state.y1[channel] = y;
            out[i * channels + channel] = static_cast<float>(y);
        }
    }
    state.localFrame += static_cast<double>(frames);
}

float shapedSample(const std::array<float, 4096>& curve, float input) {
    if (input < -1.0f) input = -1.0f;
    if (input > 1.0f) input = 1.0f;
    constexpr int kLength = 4096;
    const double position = (static_cast<double>(input) + 1.0) * 0.5 * (kLength - 1);
    int index0 = static_cast<int>(position);
    if (index0 < 0) index0 = 0;
    if (index0 > kLength - 1) index0 = kLength - 1;
    int index1 = index0 + 1;
    if (index1 > kLength - 1) index1 = kLength - 1;
    const float fraction = static_cast<float>(position - static_cast<double>(index0));
    return curve[index0] + (curve[index1] - curve[index0]) * fraction;
}

// WaveShaperCurveValues() in wave_shaper_handler.cc: float32 virtual index
// (input + 1) * (curveLength - 1) / 2, clamped to [0, curveLength - 1],
// truncated to index1, then destination = v1 + f * (v2 - v1) in float32. The
// drive modules use this rule; the limiter keeps the double-precision
// `shapedSample` it was delivered with.
float shapedDriveSample(const std::array<float, 4096>& curve, float input) {
    constexpr int kLength = 4096;
    const float virtualIndex = (input + 1.0f) * (0.5f * static_cast<float>(kLength - 1));
    if (!(virtualIndex > 0.0f)) return curve[0];
    if (virtualIndex >= static_cast<float>(kLength - 1)) return curve[kLength - 1];
    const int index1 = static_cast<int>(virtualIndex);
    const int index2 = index1 + 1;
    const float factor = virtualIndex - static_cast<float>(index1);
    return curve[index1] + factor * (curve[index2] - curve[index1]);
}

void processDrive(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<DriveNode*>(node);
    const int frames = static_cast<int>(*frameCountOut);
    if (frames <= 0) return;
    const float* in = inputs[0];
    float* out = outputs[0];
    const int channels = state.channels;
    const int available = static_cast<int>(state.stage0.size());
    const int count = frames < available ? frames : available;
    const anae::oversampling::Kernels& kernel = anae::oversampling::kernels();
    float* stage0 = state.stage0.data();
    float* stage1 = state.stage1.data();
    float* stage2 = state.stage2.data();
    float* stage3 = state.stage3.data();
    float* work = state.work.data();
    for (int channel = 0; channel < channels; ++channel) {
        anae::oversampling::DriveChainState& chain = state.chains[static_cast<size_t>(channel)];
        for (int i = 0; i < count; ++i) stage0[i] = in[i * channels + channel];
        anae::oversampling::processUpSampler(kernel, chain.up1, stage0, count, stage1, work);
        anae::oversampling::processUpSampler(kernel, chain.up2, stage1, count * 2, stage2, work);
        const int quarter = count * 4;
        for (int i = 0; i < quarter; ++i) stage2[i] = shapedDriveSample(state.curve, stage2[i]);
        anae::oversampling::processDownSampler(kernel, chain.down2, stage2, quarter, stage3, work);
        anae::oversampling::processDownSampler(kernel, chain.down1, stage3, count * 2, stage0, work);
        for (int i = 0; i < count; ++i) out[i * channels + channel] = stage0[i];
    }
    // `count` equals `frames` for every plan the ABI admits (render enforces
    // frames <= blockFrames). Leave the rest of a hypothetical oversized block
    // silent instead of reading past the work buffers.
    if (count < frames) {
        for (int i = count; i < frames; ++i) {
            for (int channel = 0; channel < channels; ++channel) out[i * channels + channel] = 0.0f;
        }
    }
}

// Linear interpolation between two integer taps, the way Blink's
// DelayLine::Process reads a fractional delay time.
inline float interpolateTap(const std::vector<float>& line, int indexA, int indexB, double fraction) {
    const float a = line[static_cast<size_t>(indexA)];
    if (fraction == 0.0) return a;
    const float b = line[static_cast<size_t>(indexB)];
    return static_cast<float>(static_cast<double>(a) + (static_cast<double>(b) - static_cast<double>(a)) * fraction);
}

void processDelay(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<DelayNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const float* in = inputs[0];
    float* out = outputs[0];
    const int channels = state.channels;
    const int maxDelay = state.maxDelayFrames;
    const double maxDelayDouble = static_cast<double>(maxDelay);
    const double wetDelay = state.wetDelayFrames;
    const double loopDelay = state.loopDelayFrames;
    const float wet = state.wet;
    const float dry = 1.0f - wet;
    const float feedback = state.feedback;
    for (ma_uint32 i = 0; i < frames; ++i) {
        double wetPosition = static_cast<double>(state.writeIndex) - wetDelay;
        while (wetPosition < 0.0) wetPosition += maxDelayDouble;
        const int wetA = static_cast<int>(wetPosition);
        const double wetFraction = wetPosition - static_cast<double>(wetA);
        const int wetB = (wetA + 1 >= maxDelay) ? 0 : wetA + 1;
        double loopPosition = static_cast<double>(state.writeIndex) - loopDelay;
        while (loopPosition < 0.0) loopPosition += maxDelayDouble;
        const int loopA = static_cast<int>(loopPosition);
        const double loopFraction = loopPosition - static_cast<double>(loopA);
        const int loopB = (loopA + 1 >= maxDelay) ? 0 : loopA + 1;
        for (int channel = 0; channel < channels; ++channel) {
            std::vector<float>& line = state.lines[static_cast<size_t>(channel)];
            const float input = in[i * channels + channel];
            const float delayed = interpolateTap(line, wetA, wetB, wetFraction);
            const float loopSample = interpolateTap(line, loopA, loopB, loopFraction);
            out[i * channels + channel] = wet * delayed + dry * input;
            line[static_cast<size_t>(state.writeIndex)] = input + feedback * loopSample;
        }
        ++state.writeIndex;
        if (state.writeIndex >= maxDelay) state.writeIndex = 0;
    }
}

void processConvolver(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<ConvolverNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const float* in = inputs[0];
    float* out = outputs[0];
    const int channels = state.channels;
    state.bank.process(in, static_cast<int>(frames), out);
    const size_t sampleCount = static_cast<size_t>(frames) * static_cast<size_t>(channels);
    if (state.mode == 0) {
        const float wet = state.wet;
        const float dry = 1.0f - wet;
        for (size_t index = 0; index < sampleCount; ++index)
            out[index] = dry * in[index] + wet * out[index];
    } else {
        const float gain = state.gain;
        for (size_t index = 0; index < sampleCount; ++index) out[index] = gain * out[index];
    }
}

void processCompressor(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<CompressorNode*>(node);
    state.compressor.process(inputs[0], static_cast<int>(*frameCountOut), outputs[0]);
}

void processLimiter(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<LimiterNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const int channels = state.channels;
    const size_t sampleCount = static_cast<size_t>(frames) * static_cast<size_t>(channels);
    state.compressor.process(inputs[0], static_cast<int>(frames), state.compressed.data());
    for (size_t index = 0; index < sampleCount; ++index)
        outputs[0][index] = shapedSample(state.curve, state.compressed[index]);
}

void processSplit(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<SplitNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const size_t samples = static_cast<size_t>(frames) * static_cast<size_t>(state.channels);
    for (int index = 0; index < state.outputs; ++index) {
        std::memcpy(outputs[index], inputs[0], samples * sizeof(float));
    }
}

void processConvert(ma_node* node, const float** inputs, ma_uint32*, float** outputs, ma_uint32* frameCountOut) {
    auto& state = *reinterpret_cast<ConvertNode*>(node);
    const ma_uint32 frames = *frameCountOut;
    const float* in = inputs[0];
    float* out = outputs[0];
    if (state.inputChannels == 1 && state.outputChannels == 2) {
        for (ma_uint32 i = 0; i < frames; ++i) {
            out[i * 2] = in[i];
            out[i * 2 + 1] = in[i];
        }
    } else if (state.inputChannels == 2 && state.outputChannels == 1) {
        for (ma_uint32 i = 0; i < frames; ++i) out[i] = 0.5f * (in[i * 2] + in[i * 2 + 1]);
    } else {
        std::memcpy(out, in, static_cast<size_t>(frames) * static_cast<size_t>(state.outputChannels) * sizeof(float));
    }
}

static const ma_node_vtable kOscVtable{processOsc, nullptr, 0, 1, 0};
static const ma_node_vtable kFmVtable{processFm, nullptr, 0, 1, 0};
static const ma_node_vtable kNoiseVtable{processNoise, nullptr, 0, 1, 0};
static const ma_node_vtable kSampleVtable{processSample, nullptr, 0, 1, 0};
static const ma_node_vtable kGainVtable{processGain, nullptr, 2, 1, 0};
static const ma_node_vtable kPanVtable{processPan, nullptr, 1, 1, 0};
static const ma_node_vtable kMixerVtable{processMixer, nullptr, MA_NODE_BUS_COUNT_UNKNOWN, 1, 0};
static const ma_node_vtable kGateVtable{processGate, nullptr, 1, 1, 0};
static const ma_node_vtable kLfoVtable{processLfo, nullptr, 0, 1, 0};
static const ma_node_vtable kFilterVtable{processFilter, nullptr, 1, 1, 0};
static const ma_node_vtable kDriveVtable{processDrive, nullptr, 1, 1, 0};
static const ma_node_vtable kDelayVtable{processDelay, nullptr, 1, 1, 0};
static const ma_node_vtable kConvolverVtable{processConvolver, nullptr, 1, 1, 0};
static const ma_node_vtable kCompressorVtable{processCompressor, nullptr, 1, 1, 0};
static const ma_node_vtable kLimiterVtable{processLimiter, nullptr, 1, 1, 0};
static const ma_node_vtable kSplitVtable{processSplit, nullptr, 1, MA_NODE_BUS_COUNT_UNKNOWN, 0};
static const ma_node_vtable kConvertVtable{processConvert, nullptr, 1, 1, 0};

// ---------------------------------------------------------------------------
// Compiled plan.
// ---------------------------------------------------------------------------

// Identity + live node pointer used by plan swaps to carry render state across
// plans: the new plan copies every compatible node's state from a node with the
// same id, moduleId and version.
struct PlanNodeRecord {
    std::string id;
    std::string moduleId;
    std::string version;
    Kind kind = Kind::Unsupported;
    BaseNode* node = nullptr;
};

struct Plan {
    ma_node_graph graph{};
    bool graphInitialized = false;
    std::vector<Asset> assets;
    std::vector<NodeHolder> nodes;
    std::vector<PlanNodeRecord> records;
    int sampleRate = 48000;
    int blockFrames = 128;
    int channels = 1;
    long long frames = 0;
    unsigned seed = 0;
    unsigned preparedNodes = 0;
    unsigned preparedConnections = 0;
    unsigned helperNodes = 0;

    ~Plan() {
        if (graphInitialized) {
            for (auto it = nodes.rbegin(); it != nodes.rend(); ++it) {
                if (it->node != nullptr) ma_node_uninit(&it->node->base, &kAllocator);
            }
            for (NodeHolder& holder : nodes) {
                if (holder.destroy != nullptr) holder.destroy(holder.node);
                holder.node = nullptr;
            }
            nodes.clear();
            ma_node_graph_uninit(&graph, &kAllocator);
        }
    }
};

template <typename T>
T* allocateNode(Plan& plan) {
    T* raw = new T();
    plan.nodes.push_back({raw, [](BaseNode* base) { delete static_cast<T*>(base); }});
    return raw;
}

bool initNode(Plan& plan, BaseNode* node, const ma_node_vtable* vtable,
    const std::vector<ma_uint32>& inputChannels, const std::vector<ma_uint32>& outputChannels) {
    ma_node_config config = ma_node_config_init();
    config.vtable = vtable;
    if (vtable->inputBusCount == MA_NODE_BUS_COUNT_UNKNOWN) config.inputBusCount = static_cast<ma_uint32>(inputChannels.size());
    if (vtable->outputBusCount == MA_NODE_BUS_COUNT_UNKNOWN) config.outputBusCount = static_cast<ma_uint32>(outputChannels.size());
    config.pInputChannels = inputChannels.empty() ? nullptr : inputChannels.data();
    config.pOutputChannels = outputChannels.empty() ? nullptr : outputChannels.data();
    return ma_node_init(&plan.graph, &config, &kAllocator, &node->base) == MA_SUCCESS;
}

// ---------------------------------------------------------------------------
// Plan compiler (control side only).
// ---------------------------------------------------------------------------

struct RuntimeNode {
    int specIndex = -1;
    BaseNode* node = nullptr;
    std::vector<int> inputBusChannels;
    std::map<std::string, int> portBus;
    int outputChannels = 0;
};

struct CompileContext {
    Plan* plan = nullptr;
    const Json* graph = nullptr;
    std::vector<NodeSpec> nodes;
    std::map<std::string, int> nodeIndex;
    std::vector<ConnectionSpec> connections;
    std::vector<std::vector<int>> incoming;
    std::vector<RuntimeNode> runtime;
    std::vector<int> resolveState;  // 0 unvisited, 1 visiting, 2 done
    int outputNode = -1;
    std::vector<char> needed;
    std::vector<int> neededOrder;

    int nodeId(const std::string& id) const {
        auto it = nodeIndex.find(id);
        return it == nodeIndex.end() ? -1 : it->second;
    }

    bool fail(const char* code, const std::string& message) {
        setError(code, message);
        return false;
    }

    std::vector<int> incomingOn(int node, const char* port) const {
        std::vector<int> result;
        for (int connectionIndex : incoming[static_cast<size_t>(node)]) {
            const ConnectionSpec& connection = connections[static_cast<size_t>(connectionIndex)];
            if (connection.toPort == port) result.push_back(connectionIndex);
        }
        return result;
    }

    int incomingCount(int node, const char* port) const {
        int count = 0;
        for (int connectionIndex : incoming[static_cast<size_t>(node)]) {
            if (connections[static_cast<size_t>(connectionIndex)].toPort == port) ++count;
        }
        return count;
    }

    double numberParameter(const NodeSpec& spec, const char* name, double fallback, bool& present) const {
        auto it = spec.parameters.find(name);
        present = it != spec.parameters.end();
        return present ? it->second : fallback;
    }

    bool requireParameter(const NodeSpec& spec, const char* name, double& out) {
        auto it = spec.parameters.find(name);
        if (it == spec.parameters.end()) return fail("INVALID_GRAPH", "node " + spec.id + " is missing parameter '" + name + "'");
        out = it->second;
        return true;
    }

    const std::vector<std::pair<double, double>>* envelopeOf(const NodeSpec& spec, const char* name) const {
        auto it = spec.envelopes.find(name);
        return it == spec.envelopes.end() ? nullptr : &it->second;
    }

    bool validateModuleForNode(NodeSpec& spec) {
        ModuleInfo info;
        std::string error;
        if (!describeModule(spec.moduleId, spec.version, info, error)) {
            if (error.rfind("UNSUPPORTED_CAPABILITY", 0) == 0) {
                return fail("UNSUPPORTED_CAPABILITY", error.substr(std::strlen("UNSUPPORTED_CAPABILITY: ")));
            }
            return fail("UNKNOWN_MODULE", error.substr(std::strlen("UNKNOWN_MODULE: ")));
        }
        spec.kind = info.kind;
        spec.versionNumber = info.version;
        return true;
    }

    bool validateParameters(NodeSpec& spec);
    bool compileEventSource(NodeSpec& spec);
    bool compileGateSchedule(NodeSpec& spec);
    bool compileSampleSchedule(NodeSpec& spec, const Asset& asset);
    bool validateConnectionToNode(const ConnectionSpec& connection);
    int resolveOutChannels(int node);
    bool buildRuntime();
    bool attach();
};

bool CompileContext::validateParameters(NodeSpec& spec) {
    auto requireRange = [&](const char* name, double minimum, double maximum) -> bool {
        double value = 0.0;
        if (!requireParameter(spec, name, value)) return false;
        if (value < minimum || value > maximum) {
            return fail("INVALID_GRAPH", "node " + spec.id + " parameter '" + name + "' is out of range");
        }
        return true;
    };
    switch (spec.kind) {
        case Kind::Sine:
        case Kind::Triangle:
        case Kind::Square:
        case Kind::Sawtooth: {
            double frequency = 0.0;
            return requireParameter(spec, "frequency", frequency);
        }
        case Kind::Fm: {
            double frequency = 0.0, ratio = 0.0, depth = 0.0;
            if (!requireParameter(spec, "frequency", frequency) || !requireParameter(spec, "ratio", ratio)
                || !requireParameter(spec, "depth", depth)) return false;
            if (frequency < 20.0 || frequency > 8000.0) return fail("INVALID_GRAPH", "node " + spec.id + " FM carrier frequency is out of range");
            if (ratio < 0.25 || ratio > 12.0) return fail("INVALID_GRAPH", "node " + spec.id + " FM ratio is out of range");
            if (depth < 0.0 || depth > 10.0) return fail("INVALID_GRAPH", "node " + spec.id + " FM depth is out of range");
            return true;
        }
        case Kind::WhiteNoise:
        case Kind::PinkNoise:
            return true;
        case Kind::NoiseBurst: {
            double duration = 0.0;
            if (!requireParameter(spec, "duration", duration)) return false;
            if (duration < 0.005 || duration > 0.08) return fail("INVALID_GRAPH", "Noise burst duration must be between 0.005 and 0.08 seconds.");
            return true;
        }
        case Kind::SamplePlayer: {
            double handleNumber = 0.0;
            if (!requireParameter(spec, "sampleId", handleNumber)) return false;
            const long long handle = static_cast<long long>(handleNumber);
            if (handleNumber != static_cast<double>(handle) || handle <= 0) {
                return fail("INVALID_GRAPH", "The sample player needs a positive sample handle.");
            }
            bool present = false;
            const double loop = numberParameter(spec, "loop", 0.0, present);
            (void)present;
            if (spec.versionNumber == 200 && loop != 0.0 && loop != 1.0) {
                return fail("INVALID_GRAPH", "Sample player " + spec.id + " loop must be 0 or 1.");
            }
            spec.assetIndex = -1;
            for (size_t index = 0; index < plan->assets.size(); ++index) {
                if (plan->assets[index].handle == handle) { spec.assetIndex = static_cast<int>(index); break; }
            }
            if (spec.assetIndex < 0) return fail("UNSUPPORTED_CAPABILITY", "Sample " + std::to_string(handle) + " is missing from this session.");
            if (plan->assets[static_cast<size_t>(spec.assetIndex)].sampleRate <= 0) {
                return fail("INVALID_GRAPH", "Sample " + std::to_string(handle) + " has no sample rate.");
            }
            spec.sampleLoop = spec.versionNumber == 200 && loop == 1.0;
            return true;
        }
        case Kind::Gain: {
            double level = 0.0;
            return requireParameter(spec, "gain", level);
        }
        case Kind::Pan: {
            double pan = 0.0;
            if (!requireParameter(spec, "pan", pan)) return false;
            if (pan < -1.0 || pan > 1.0) return fail("INVALID_GRAPH", "The pan value is missing.");
            return true;
        }
        case Kind::Mixer: {
            bool present = false;
            const double raw = numberParameter(spec, "inputs", 2.0, present);
            if (std::floor(raw) != raw || raw < 1.0 || raw > 8.0) {
                return fail("INVALID_GRAPH", "The mixer input count must be an integer from 1 to 8.");
            }
            return true;
        }
        case Kind::Gate:
            return true;
        case Kind::Lfo: {
            double rate = 0.0, depth = 0.0;
            if (!requireParameter(spec, "rate", rate) || !requireParameter(spec, "depth", depth)) return false;
            if (rate <= 0.0) return fail("INVALID_GRAPH", "The LFO rate or depth is missing.");
            if (depth < 0.0) return fail("INVALID_GRAPH", "The LFO rate or depth is missing.");
            return true;
        }
        case Kind::EventSource: {
            bool atPresent = false, intervalPresent = false, countPresent = false;
            const double atSeconds = numberParameter(spec, "atSeconds", 0.1, atPresent);
            const double intervalSeconds = numberParameter(spec, "intervalSeconds", 0.0, intervalPresent);
            const double countNumber = numberParameter(spec, "count", 1.0, countPresent);
            (void)atPresent; (void)intervalPresent; (void)countPresent;
            if (atSeconds < 0.0 || atSeconds > 30.0) {
                return fail("INVALID_GRAPH", "Event source " + spec.id + " atSeconds must be between 0 and 30 seconds.");
            }
            if (intervalSeconds < 0.0 || intervalSeconds > 10.0) {
                return fail("INVALID_GRAPH", "Event source " + spec.id + " intervalSeconds must be between 0 and 10 seconds.");
            }
            if (std::floor(countNumber) != countNumber || countNumber < 1.0 || countNumber > 16.0) {
                return fail("INVALID_GRAPH", "Event source " + spec.id + " count must be an integer from 1 to 16.");
            }
            if (countNumber > 1.0 && intervalSeconds <= 0.0) {
                return fail("INVALID_GRAPH", "Event source " + spec.id + " needs a positive intervalSeconds when count is greater than 1.");
            }
            return true;
        }
        case Kind::Lowpass:
        case Kind::Highpass:
        case Kind::Bandpass:
        case Kind::Notch:
        case Kind::ParametricEq: {
            double frequency = 0.0, q = 0.0, gain = 0.0;
            if (!requireParameter(spec, "frequency", frequency)) return false;
            const bool usesResonance = spec.kind == Kind::Lowpass || spec.kind == Kind::Highpass;
            if (!requireParameter(spec, usesResonance ? "resonance" : "q", q)) return false;
            if (spec.kind == Kind::ParametricEq && !requireParameter(spec, "gain", gain)) return false;
            return true;
        }
        case Kind::Distortion:
        case Kind::Saturation: {
            double drive = 0.0;
            if (!requireParameter(spec, "drive", drive)) return false;
            if (drive <= 0.0) return fail("INVALID_GRAPH", "The drive value is missing.");
            return true;
        }
        case Kind::Delay: {
            double timeMs = 0.0, feedback = 0.0, wet = 0.0;
            if (!requireParameter(spec, "timeMs", timeMs) || !requireParameter(spec, "feedback", feedback)
                || !requireParameter(spec, "wet", wet)) return false;
            if (timeMs <= 0.0 || feedback < 0.0 || feedback >= 1.0 || wet < 0.0 || wet > 1.0) {
                return fail("INVALID_GRAPH", "The delay time, feedback or wet mix is missing.");
            }
            // M2.5-05e: the ring is sized for the module's declared maximum
            // (1000 ms). Reject anything longer instead of silently clamping or
            // allocating an unbounded line; the prepared-plan path validates
            // against the same module range before the plan reaches the engine.
            if (timeMs > kDelayMaxTimeMs) {
                return fail("INVALID_GRAPH", "The delay time must not exceed 1000 ms.");
            }
            return true;
        }
        case Kind::Reverb: {
            double tailSeconds = 0.0, wet = 0.0;
            if (!requireParameter(spec, "tailSeconds", tailSeconds) || !requireParameter(spec, "wet", wet)) return false;
            if (!(tailSeconds > 0.0) || !std::isfinite(tailSeconds) || wet < 0.0 || wet > 1.0) {
                return fail("INVALID_GRAPH", "The reverb tail or wet mix is missing.");
            }
            // The public module range is 0.2-3 s (packages/sdk/src/builtin-modules.ts);
            // keep a hard cap so a hostile plan cannot allocate an unbounded IR.
            if (tailSeconds > 30.0 || tailSeconds * static_cast<double>(plan->sampleRate) > 2000000.0) {
                return fail("INVALID_GRAPH", "The reverb tail is too long for the native engine.");
            }
            return true;
        }
        case Kind::ModalResonator: {
            double frequency = 0.0, decaySeconds = 0.0, gain = 0.0;
            if (!requireParameter(spec, "frequency", frequency) || !requireParameter(spec, "decay", decaySeconds)
                || !requireParameter(spec, "gain", gain)) return false;
            if (frequency < 40.0 || frequency > 2000.0) {
                return fail("INVALID_GRAPH", "The modal frequency, decay or gain is missing or out of range.");
            }
            if (decaySeconds < 0.05 || decaySeconds > 1.2) {
                return fail("INVALID_GRAPH", "The modal frequency, decay or gain is missing or out of range.");
            }
            if (gain < 0.0 || gain > 1.0) {
                return fail("INVALID_GRAPH", "The modal frequency, decay or gain is missing or out of range.");
            }
            return true;
        }
        case Kind::Compressor: {
            double threshold = 0.0, ratio = 0.0;
            if (!requireParameter(spec, "threshold", threshold) || !requireParameter(spec, "ratio", ratio)) return false;
            if (threshold < -60.0 || threshold > 0.0 || ratio < 1.0 || ratio > 20.0) {
                return fail("INVALID_GRAPH", "The compressor threshold or ratio is missing.");
            }
            return true;
        }
        case Kind::Limiter: {
            double ceiling = 0.0;
            if (!requireParameter(spec, "ceiling", ceiling)) return false;
            if (ceiling < -60.0 || ceiling > 0.0) {
                return fail("INVALID_GRAPH", "The limiter ceiling is missing.");
            }
            return true;
        }
        default:
            return true;
    }
}

bool CompileContext::compileEventSource(NodeSpec& spec) {
    bool present = false;
    const double atSeconds = numberParameter(spec, "atSeconds", 0.1, present);
    const double intervalSeconds = numberParameter(spec, "intervalSeconds", 0.0, present);
    const double countNumber = numberParameter(spec, "count", 1.0, present);
    const long long count = static_cast<long long>(countNumber);
    spec.events.times.clear();
    spec.events.sequences.clear();
    for (long long index = 0; index < count; ++index) {
        const double raw = atSeconds + static_cast<double>(index) * intervalSeconds;
        const double rounded = std::round(raw * 1.0e9) / 1.0e9;
        spec.events.times.push_back(rounded);
        spec.events.sequences.push_back(static_cast<unsigned>(index));
    }
    return true;
}

bool CompileContext::compileGateSchedule(NodeSpec& spec) {
    struct Scheduled { double time; bool open; int rank; double order; };
    std::vector<Scheduled> scheduled;
    if (const Json* timeline = graph->find("timeline"); timeline != nullptr) {
        if (!timeline->isArray()) return fail("INVALID_GRAPH", "graph.timeline must be an array");
        unsigned triggerIndex = 0;
        for (const Json& event : timeline->items) {
            if (!event.isObject()) continue;
            std::string type;
            if (!jsonString(event.find("type"), type) || type != "trigger") continue;
            const Json* target = event.find("target");
            if (target == nullptr || !target->isObject()) continue;
            std::string targetNode;
            if (!jsonString(target->find("nodeId"), targetNode) || targetNode != spec.id) continue;
            std::string targetPort;
            if (!jsonString(target->find("portId"), targetPort)) continue;
            if (targetPort != "open" && targetPort != "close") {
                return fail("UNSUPPORTED_CAPABILITY", "Timeline event " + spec.id + " targets unknown gate input " + targetPort + ".");
            }
            double timeSeconds = 0.0;
            if (!jsonNumber(event.find("timeSeconds"), timeSeconds)) {
                return fail("INVALID_GRAPH", "Timeline event for gate " + spec.id + " needs a numeric timeSeconds.");
            }
            scheduled.push_back({timeSeconds, targetPort == "open", 0, static_cast<double>(triggerIndex)});
            ++triggerIndex;
        }
    }
    unsigned connectionIndex = 0;
    for (int connectionIndexValue : incoming[static_cast<size_t>(nodeId(spec.id))]) {
        const ConnectionSpec& connection = connections[static_cast<size_t>(connectionIndexValue)];
        if (connection.toPort != "open" && connection.toPort != "close") continue;
        const NodeSpec& source = nodes[static_cast<size_t>(connection.from)];
        if (source.kind != Kind::EventSource) {
            return fail("UNSUPPORTED_CAPABILITY", "Event input " + spec.id + "." + connection.toPort
                + " is driven by " + source.id + ", which is not an event producer.");
        }
        for (size_t eventIndex = 0; eventIndex < source.events.times.size(); ++eventIndex) {
            scheduled.push_back({source.events.times[eventIndex], connection.toPort == "open", 1,
                static_cast<double>(connectionIndex) * 1000000.0 + static_cast<double>(source.events.sequences[eventIndex])});
        }
        ++connectionIndex;
    }
    std::stable_sort(scheduled.begin(), scheduled.end(), [](const Scheduled& left, const Scheduled& right) {
        if (left.time != right.time) return left.time < right.time;
        if (left.rank != right.rank) return left.rank < right.rank;
        return left.order < right.order;
    });
    spec.gateEvents.clear();
    for (const Scheduled& event : scheduled) {
        // Chrome's AudioParamTimeline takes the first frame whose time reaches
        // the event: event->Time() * sample_rate is compared with the integer
        // frame, so the effective frame is ceil(time * sampleRate) with no
        // epsilon. The old 1e-9 fudge moved 0.14 s one sample early, because
        // 0.14 * 48000 evaluates to 6720.000000000001 in double.
        double frameValue = std::ceil(event.time * static_cast<double>(plan->sampleRate));
        if (frameValue < 0.0) frameValue = 0.0;
        spec.gateEvents.push_back({static_cast<long long>(frameValue), event.open});
    }
    return true;
}

bool CompileContext::compileSampleSchedule(NodeSpec& spec, const Asset& asset) {
    struct Scheduled { double time; bool start; int rank; double order; };
    std::vector<Scheduled> scheduled;
    if (const Json* timeline = graph->find("timeline"); timeline != nullptr) {
        if (!timeline->isArray()) return fail("INVALID_GRAPH", "graph.timeline must be an array");
        unsigned triggerIndex = 0;
        for (const Json& event : timeline->items) {
            if (!event.isObject()) continue;
            std::string type;
            if (!jsonString(event.find("type"), type) || type != "trigger") continue;
            const Json* target = event.find("target");
            if (target == nullptr || !target->isObject()) continue;
            std::string targetNode;
            if (!jsonString(target->find("nodeId"), targetNode) || targetNode != spec.id) continue;
            std::string targetPort;
            if (!jsonString(target->find("portId"), targetPort)) continue;
            if (targetPort != "start" && targetPort != "stop") {
                return fail("UNSUPPORTED_CAPABILITY", "Timeline event " + spec.id + " targets unknown sample-player input " + targetPort + ".");
            }
            double timeSeconds = 0.0;
            if (!jsonNumber(event.find("timeSeconds"), timeSeconds)) {
                return fail("INVALID_GRAPH", "Timeline event for sample player " + spec.id + " needs a numeric timeSeconds.");
            }
            scheduled.push_back({timeSeconds, targetPort == "start", 0, static_cast<double>(triggerIndex)});
            ++triggerIndex;
        }
    }
    unsigned connectionIndex = 0;
    for (int connectionIndexValue : incoming[static_cast<size_t>(nodeId(spec.id))]) {
        const ConnectionSpec& connection = connections[static_cast<size_t>(connectionIndexValue)];
        if (connection.toPort != "start" && connection.toPort != "stop") continue;
        const NodeSpec& source = nodes[static_cast<size_t>(connection.from)];
        if (source.kind != Kind::EventSource) {
            return fail("UNSUPPORTED_CAPABILITY", "Event input " + spec.id + "." + connection.toPort
                + " is driven by " + source.id + ", which is not an event producer.");
        }
        for (size_t eventIndex = 0; eventIndex < source.events.times.size(); ++eventIndex) {
            scheduled.push_back({source.events.times[eventIndex], connection.toPort == "start", 1,
                static_cast<double>(connectionIndex) * 1000000.0 + static_cast<double>(source.events.sequences[eventIndex])});
        }
        ++connectionIndex;
    }
    std::stable_sort(scheduled.begin(), scheduled.end(), [](const Scheduled& left, const Scheduled& right) {
        if (left.time != right.time) return left.time < right.time;
        if (left.rank != right.rank) return left.rank < right.rank;
        return left.order < right.order;
    });
    bool sawStart = false;
    for (const Scheduled& event : scheduled) {
        if (event.start) { sawStart = true; break; }
    }
    const bool implicitStart = !sawStart;
    const double sampleRate = static_cast<double>(plan->sampleRate);
    const double naturalFramesExact = static_cast<double>(asset.frames) * sampleRate / static_cast<double>(asset.sampleRate);
    const long long naturalFrames = std::max<long long>(1, std::llround(naturalFramesExact));
    const long long windowEnd = plan->frames;
    std::vector<SampleVoice> voices;
    long long activeStart = implicitStart ? 0 : -1;
    auto closeVoice = [&](long long at) {
        if (activeStart < 0) return;
        long long naturalEnd = activeStart + naturalFrames;
        long long stop = spec.sampleLoop ? at : std::min(at, naturalEnd);
        if (stop < activeStart) stop = activeStart;
        voices.push_back({activeStart, stop});
        activeStart = -1;
    };
    for (const Scheduled& event : scheduled) {
        long long at = std::llround(event.time * sampleRate);
        if (at < 0) at = 0;
        if (event.start) {
            closeVoice(at);
            activeStart = at;
        } else {
            closeVoice(at);
        }
    }
    if (activeStart >= 0) {
        const long long naturalEnd = activeStart + naturalFrames;
        const long long stop = spec.sampleLoop ? windowEnd : std::min(windowEnd, naturalEnd);
        if (stop >= activeStart) voices.push_back({activeStart, stop});
    }
    spec.sampleVoices.clear();
    for (const SampleVoice& voice : voices) {
        if (voice.startFrame < windowEnd) spec.sampleVoices.push_back(voice);
    }
    return true;
}

bool CompileContext::validateConnectionToNode(const ConnectionSpec& connection) {
    const NodeSpec& to = nodes[static_cast<size_t>(connection.to)];
    const NodeSpec& from = nodes[static_cast<size_t>(connection.from)];
    const std::string& port = connection.toPort;
    auto audioOutput = [&]() -> bool {
        if (connection.fromPort != "audioOut") {
            return fail("UNSUPPORTED_CAPABILITY", "Connection to " + to.id + "." + port + " must come from an audioOut port.");
        }
        if (from.outputChannels <= 0) {
            return fail("UNSUPPORTED_CAPABILITY", from.id + " does not produce audio for " + to.id + "." + port + ".");
        }
        return true;
    };
    auto eventInput = [&]() -> bool {
        if (connection.fromPort != "eventOut" || from.kind != Kind::EventSource) {
            return fail("UNSUPPORTED_CAPABILITY", "Event input " + to.id + "." + port + " is driven by " + from.id
                + ", which is not an event producer.");
        }
        return true;
    };
    switch (to.kind) {
        case Kind::Gain:
            if (port == "audioIn") return audioOutput();
            if (port == "modulationIn") {
                if (connection.fromPort != "controlOut" || from.kind != Kind::Lfo) {
                    return fail("UNSUPPORTED_CAPABILITY", "Only an LFO can modulate " + to.id + ".modulationIn.");
                }
                return true;
            }
            return fail("UNSUPPORTED_CAPABILITY", "Unknown gain input " + to.id + "." + port + ".");
        case Kind::Pan:
        case Kind::Lowpass:
        case Kind::Highpass:
        case Kind::Bandpass:
        case Kind::Notch:
        case Kind::ParametricEq:
        case Kind::Distortion:
        case Kind::Saturation:
        case Kind::Delay:
        case Kind::Reverb:
        case Kind::ModalResonator:
        case Kind::Compressor:
        case Kind::Limiter:
            if (port == "audioIn") return audioOutput();
            return fail("UNSUPPORTED_CAPABILITY", "Unknown input " + to.id + "." + port + ".");
        case Kind::Gate:
            if (port == "audioIn") return audioOutput();
            if (port == "open" || port == "close") return eventInput();
            return fail("UNSUPPORTED_CAPABILITY", "Unknown gate input " + to.id + "." + port + ".");
        case Kind::SamplePlayer:
            if (port == "audioIn") return fail("UNSUPPORTED_CAPABILITY", "The sample player has no audio input.");
            if (to.versionNumber == 200 && (port == "start" || port == "stop")) return eventInput();
            return fail("UNSUPPORTED_CAPABILITY", "Unknown sample-player input " + to.id + "." + port + ".");
        case Kind::Mixer: {
            if (port.rfind("in", 0) != 0) return fail("UNSUPPORTED_CAPABILITY", "Unknown mixer input " + to.id + "." + port + ".");
            const int index = std::atoi(port.c_str() + 2);
            if (index < 1 || index > 8) return fail("UNSUPPORTED_CAPABILITY", "Unknown mixer input " + to.id + "." + port + ".");
            return audioOutput();
        }
        default:
            return fail("UNSUPPORTED_CAPABILITY", to.id + " has no input port " + port + ".");
    }
}

int CompileContext::resolveOutChannels(int node) {
    if (resolveState[static_cast<size_t>(node)] == 2) return nodes[static_cast<size_t>(node)].outputChannels;
    if (resolveState[static_cast<size_t>(node)] == 1) {
        fail("UNSUPPORTED_CAPABILITY", "The audio path contains a cycle.");
        return -1;
    }
    NodeSpec& spec = nodes[static_cast<size_t>(node)];
    resolveState[static_cast<size_t>(node)] = 1;
    auto finish = [&](int channels) {
        spec.outputChannels = channels;
        resolveState[static_cast<size_t>(node)] = 2;
        return channels;
    };
    auto resolveAudioInput = [&](const char* portName) -> int {
        const std::vector<int> list = incomingOn(node, portName);
        if (list.size() != 1) {
            fail("UNSUPPORTED_CAPABILITY", "Connect exactly one audio source to " + spec.id + "." + portName + ".");
            return -1;
        }
        const ConnectionSpec& connection = connections[static_cast<size_t>(list[0])];
        if (connection.fromPort != "audioOut") {
            fail("UNSUPPORTED_CAPABILITY", "Connect exactly one audio source to " + spec.id + "." + portName + ".");
            return -1;
        }
        const int sourceChannels = resolveOutChannels(connection.from);
        if (sourceChannels < 0) return -1;
        return sourceChannels;
    };
    switch (spec.kind) {
        case Kind::Sine:
        case Kind::Triangle:
        case Kind::Square:
        case Kind::Sawtooth:
        case Kind::Fm:
        case Kind::WhiteNoise:
        case Kind::PinkNoise:
        case Kind::NoiseBurst:
            return finish(1);
        case Kind::SamplePlayer: {
            const Asset& asset = plan->assets[static_cast<size_t>(spec.assetIndex)];
            return finish(asset.channels);
        }
        case Kind::Lfo:
            return finish(1);
        case Kind::EventSource:
            return finish(0);
        case Kind::Gain:
        case Kind::Gate:
        case Kind::Lowpass:
        case Kind::Highpass:
        case Kind::Bandpass:
        case Kind::Notch:
        case Kind::ParametricEq:
        case Kind::Distortion:
        case Kind::Saturation:
        case Kind::Delay:
        case Kind::Reverb:
        case Kind::ModalResonator:
        case Kind::Compressor:
        case Kind::Limiter: {
            const int channels = resolveAudioInput("audioIn");
            if (channels < 0) return -1;
            spec.inputChannels = channels;
            return finish(channels);
        }
        case Kind::Pan: {
            const int channels = resolveAudioInput("audioIn");
            if (channels < 0) return -1;
            spec.inputChannels = channels;
            return finish(2);
        }
        case Kind::Mixer: {
            bool present = false;
            const double rawCount = numberParameter(spec, "inputs", 2.0, present);
            const int inputCount = static_cast<int>(rawCount);
            int outputChannels = 1;
            int connected = 0;
            for (int index = 1; index <= 8; ++index) {
                const std::string port = "in" + std::to_string(index);
                const std::vector<int> list = incomingOn(node, port.c_str());
                if (index > inputCount) {
                    if (!list.empty()) {
                        fail("UNSUPPORTED_CAPABILITY", "Mixer input " + spec.id + "." + port + " is outside the active input count.");
                        return -1;
                    }
                    continue;
                }
                if (list.size() > 1) {
                    fail("UNSUPPORTED_CAPABILITY", "Connect exactly one audio source to " + spec.id + "." + port + ".");
                    return -1;
                }
                if (list.empty()) continue;
                const ConnectionSpec& connection = connections[static_cast<size_t>(list[0])];
                if (connection.fromPort != "audioOut") {
                    fail("UNSUPPORTED_CAPABILITY", "Connect exactly one audio source to " + spec.id + "." + port + ".");
                    return -1;
                }
                const int channels = resolveOutChannels(connection.from);
                if (channels < 0) return -1;
                if (channels > outputChannels) outputChannels = channels;
                ++connected;
            }
            if (connected == 0) {
                fail("UNSUPPORTED_CAPABILITY", "Connect at least one audio source to " + spec.id + ".");
                return -1;
            }
            return finish(outputChannels);
        }
        default:
            fail("UNSUPPORTED_CAPABILITY", "No renderer for " + spec.moduleId + "@" + spec.version + ".");
            return -1;
    }
}

bool CompileContext::buildRuntime() {
    const int sampleRate = plan->sampleRate;
    const double sampleRateDouble = static_cast<double>(sampleRate);
    runtime.resize(nodes.size());
    for (int node : neededOrder) {
        NodeSpec& spec = nodes[static_cast<size_t>(node)];
        RuntimeNode& info = runtime[static_cast<size_t>(node)];
        info.specIndex = node;
        info.outputChannels = spec.outputChannels;
        const std::vector<ma_uint32> one{1};
        std::vector<ma_uint32> outputs;
        std::vector<ma_uint32> inputs;
        if (spec.outputChannels > 0) outputs.push_back(static_cast<ma_uint32>(spec.outputChannels));
        switch (spec.kind) {
            case Kind::Sine:
            case Kind::Triangle:
            case Kind::Square:
            case Kind::Sawtooth: {
                auto* state = allocateNode<OscNode>(*plan);
                state->sampleRate = sampleRateDouble;
                state->invSampleRate = 1.0 / sampleRateDouble;
                switch (spec.kind) {
                    case Kind::Sine: state->wave = 0; break;
                    case Kind::Triangle: state->wave = 1; break;
                    case Kind::Square: state->wave = 2; break;
                    default: state->wave = 3; break;
                }
                if (state->wave != 0) {
                    // Blink periodic-wave tables for triangle/square/sawtooth
                    // (see blink_periodic_wave.h). Shared, generated on the
                    // control side, read-only on the render path.
                    const int shape = spec.kind == Kind::Triangle ? anae::periodic::kTriangle
                        : (spec.kind == Kind::Square ? anae::periodic::kSquare : anae::periodic::kSawtooth);
                    state->tables = &anae::periodic::tables(shape, static_cast<float>(sampleRateDouble));
                    state->hasFrequencyEnvelope = envelopeOf(spec, "frequency") != nullptr;
                }
                double frequency = 0.0;
                requireParameter(spec, "frequency", frequency);
                state->frequency.assign(frequency, envelopeOf(spec, "frequency"), sampleRateDouble);
                if (!initNode(*plan, state, &kOscVtable, {}, outputs)) return fail("INTERNAL", "failed to initialize oscillator node");
                info.node = state;
                break;
            }
            case Kind::Fm: {
                auto* state = allocateNode<FmNode>(*plan);
                state->sampleRate = sampleRateDouble;
                state->invSampleRate = 1.0 / sampleRateDouble;
                double frequency = 0.0, ratio = 0.0, depth = 0.0;
                requireParameter(spec, "frequency", frequency);
                requireParameter(spec, "ratio", ratio);
                requireParameter(spec, "depth", depth);
                state->frequency.assign(frequency, envelopeOf(spec, "frequency"), sampleRateDouble);
                state->ratio = ratio;
                state->depth = depth;
                if (!initNode(*plan, state, &kFmVtable, {}, outputs)) return fail("INTERNAL", "failed to initialize FM node");
                info.node = state;
                break;
            }
            case Kind::WhiteNoise:
            case Kind::PinkNoise:
            case Kind::NoiseBurst: {
                auto* state = allocateNode<NoiseNode>(*plan);
                state->sampleRate = sampleRateDouble;
                const double durationSeconds = static_cast<double>(plan->frames) / sampleRateDouble;
                double lengthSeconds = durationSeconds;
                if (spec.kind == Kind::NoiseBurst) {
                    double duration = 0.0;
                    requireParameter(spec, "duration", duration);
                    lengthSeconds = std::min(durationSeconds, duration);
                    state->burstFrames = std::max<long long>(1, static_cast<long long>(std::ceil(duration * sampleRateDouble)));
                    state->color = 2;
                } else {
                    state->color = spec.kind == Kind::PinkNoise ? 1 : 0;
                }
                state->length = std::max<long long>(1, static_cast<long long>(std::ceil(lengthSeconds * sampleRateDouble)));
                const std::string colorKey = spec.kind == Kind::PinkNoise ? "pink" : "white";
                const std::string seedText = std::to_string(plan->seed) + ":" + spec.id + ":" + colorKey;
                state->rng = RandomSequence(fnv1a32(seedText));
                if (!initNode(*plan, state, &kNoiseVtable, {}, outputs)) return fail("INTERNAL", "failed to initialize noise node");
                info.node = state;
                break;
            }
            case Kind::SamplePlayer: {
                const Asset& asset = plan->assets[static_cast<size_t>(spec.assetIndex)];
                auto* state = allocateNode<SampleNode>(*plan);
                state->pcm = asset.pcm.data();
                state->assetChannels = asset.channels;
                state->assetFrames = asset.frames;
                state->ratio = static_cast<double>(asset.sampleRate) / sampleRateDouble;
                state->loop = spec.sampleLoop;
                if (spec.versionNumber == 100) {
                    state->voices.push_back({0, plan->frames});
                } else {
                    state->voices = spec.sampleVoices;
                }
                if (!initNode(*plan, state, &kSampleVtable, {}, outputs)) return fail("INTERNAL", "failed to initialize sample node");
                info.node = state;
                break;
            }
            case Kind::Gain: {
                auto* state = allocateNode<GainNode>(*plan);
                state->channels = spec.inputChannels;
                state->sampleRate = sampleRateDouble;
                state->invSampleRate = 1.0 / sampleRateDouble;
                double level = 0.0;
                requireParameter(spec, "gain", level);
                state->level.assign(level, envelopeOf(spec, "gain"), sampleRateDouble);
                inputs = {static_cast<ma_uint32>(spec.inputChannels), 1u};
                info.inputBusChannels = {spec.inputChannels, 1};
                info.portBus["audioIn"] = 0;
                info.portBus["modulationIn"] = 1;
                const std::vector<int> modulations = incomingOn(node, "modulationIn");
                if (modulations.size() > 1) return fail("UNSUPPORTED_CAPABILITY", "Connect at most one control source to " + spec.id + ".modulationIn.");
                if (modulations.size() == 1) {
                    const ConnectionSpec& connection = connections[static_cast<size_t>(modulations[0])];
                    if (connection.fromPort != "controlOut" || nodes[static_cast<size_t>(connection.from)].kind != Kind::Lfo) {
                        return fail("UNSUPPORTED_CAPABILITY", "Only an LFO can modulate " + spec.id + ".modulationIn.");
                    }
                    state->modulation = true;
                    double depth = 0.5;
                    requireParameter(nodes[static_cast<size_t>(connection.from)], "depth", depth);
                    state->modulationBase = 1.0 - depth * 0.5;
                }
                if (!initNode(*plan, state, &kGainVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize gain node");
                info.node = state;
                break;
            }
            case Kind::Pan: {
                auto* state = allocateNode<PanNode>(*plan);
                state->channels = spec.inputChannels;
                double pan = 0.0;
                requireParameter(spec, "pan", pan);
                state->pan = pan;
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kPanVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize pan node");
                info.node = state;
                break;
            }
            case Kind::Mixer: {
                auto* state = allocateNode<MixerNode>(*plan);
                state->channels = spec.outputChannels;
                int bus = 0;
                for (int index = 1; index <= 8; ++index) {
                    const std::string port = "in" + std::to_string(index);
                    const std::vector<int> list = incomingOn(node, port.c_str());
                    if (list.empty()) continue;
                    const ConnectionSpec& connection = connections[static_cast<size_t>(list[0])];
                    const int channels = nodes[static_cast<size_t>(connection.from)].outputChannels;
                    inputs.push_back(static_cast<ma_uint32>(channels));
                    info.inputBusChannels.push_back(channels);
                    info.portBus[port] = bus;
                    state->inputChannels.push_back(channels);
                    ++bus;
                }
                state->inputCount = bus;
                if (!initNode(*plan, state, &kMixerVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize mixer node");
                info.node = state;
                break;
            }
            case Kind::Gate: {
                auto* state = allocateNode<GateNode>(*plan);
                state->channels = spec.inputChannels;
                state->invSampleRate = 1.0 / sampleRateDouble;
                state->events = spec.gateEvents;
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kGateVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize gate node");
                info.node = state;
                break;
            }
            case Kind::EventSource:
                // Event sources have no audio node: their events are compiled
                // into the gate / sample-player schedules.
                info.node = nullptr;
                break;
            case Kind::Lfo: {
                auto* state = allocateNode<LfoNode>(*plan);
                state->sampleRate = sampleRateDouble;
                state->invSampleRate = 1.0 / sampleRateDouble;
                double rate = 0.0, depth = 0.0;
                requireParameter(spec, "rate", rate);
                requireParameter(spec, "depth", depth);
                state->rate = rate;
                state->depth = depth;
                if (!initNode(*plan, state, &kLfoVtable, {}, outputs)) return fail("INTERNAL", "failed to initialize LFO node");
                info.node = state;
                break;
            }
            case Kind::Lowpass:
            case Kind::Highpass:
            case Kind::Bandpass:
            case Kind::Notch:
            case Kind::ParametricEq: {
                auto* state = allocateNode<FilterNode>(*plan);
                switch (spec.kind) {
                    case Kind::Lowpass: state->type = 0; break;
                    case Kind::Highpass: state->type = 1; break;
                    case Kind::Bandpass: state->type = 2; break;
                    case Kind::Notch: state->type = 3; break;
                    default: state->type = 4; break;
                }
                state->channels = spec.inputChannels;
                state->sampleRate = sampleRateDouble;
                state->invSampleRate = 1.0 / sampleRateDouble;
                state->hasFrequencyEnvelope = envelopeOf(spec, "frequency") != nullptr;
                const char* qName = (state->type == 0 || state->type == 1) ? "resonance" : "q";
                state->hasQEnvelope = envelopeOf(spec, qName) != nullptr;
                state->hasGainEnvelope = state->type == 4 && envelopeOf(spec, "gain") != nullptr;
                double frequency = 0.0, q = 0.0, gain = 0.0;
                requireParameter(spec, "frequency", frequency);
                requireParameter(spec, qName, q);
                if (state->type == 4) requireParameter(spec, "gain", gain);
                state->frequency.assign(frequency, envelopeOf(spec, "frequency"), sampleRateDouble);
                state->q.assign(q, envelopeOf(spec, qName), sampleRateDouble);
                state->gainDb.assign(gain, envelopeOf(spec, "gain"), sampleRateDouble);
                computeBiquad(state->type, state->sampleRate, frequency, q, gain,
                    state->b0, state->b1, state->b2, state->a1, state->a2);
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kFilterVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize filter node");
                info.node = state;
                break;
            }
            case Kind::Distortion:
            case Kind::Saturation: {
                auto* state = allocateNode<DriveNode>(*plan);
                state->channels = spec.inputChannels;
                state->blockFrames = plan->blockFrames;
                double drive = 0.0;
                requireParameter(spec, "drive", drive);
                const bool distortion = spec.kind == Kind::Distortion;
                for (int index = 0; index < 4096; ++index) {
                    const double input = static_cast<double>(index) * 2.0 / 4095.0 - 1.0;
                    double value = 0.0;
                    if (distortion) {
                        value = std::max(-1.0, std::min(1.0, input * drive)) * 0.5;
                    } else {
                        value = std::tanh(input * drive) * (0.5 / std::tanh(drive));
                    }
                    state->curve[static_cast<size_t>(index)] = static_cast<float>(value);
                }
                const size_t block = static_cast<size_t>(plan->blockFrames);
                state->chains.resize(static_cast<size_t>(spec.inputChannels));
                state->stage0.assign(block, 0.0f);
                state->stage1.assign(block * 2, 0.0f);
                state->stage2.assign(block * 4, 0.0f);
                state->stage3.assign(block * 2, 0.0f);
                state->work.assign(anae::oversampling::kHistorySize + block * 4, 0.0f);
                // Build the shared resampling kernels on the control side; the
                // render path only reads them.
                (void)anae::oversampling::kernels();
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kDriveVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize drive node");
                info.node = state;
                break;
            }
            case Kind::Delay: {
                auto* state = allocateNode<DelayNode>(*plan);
                state->channels = spec.inputChannels;
                double timeMs = 0.0, feedback = 0.0, wet = 0.0;
                requireParameter(spec, "timeMs", timeMs);
                requireParameter(spec, "feedback", feedback);
                requireParameter(spec, "wet", wet);
                const double timeFrames = std::max(1.0, timeMs * sampleRateDouble / 1000.0);
                state->delayFrames = timeFrames;
                // Reference alignment: the Web Audio renderer compensates the
                // one-render-quantum latency Chrome forces into a DelayNode
                // feedback cycle by subtracting 128 frames from delayTime; the
                // cycle then restores it on re-entry. Reproduce both taps (see
                // DelayNode). Without feedback Chrome is not in a cycle, so the
                // plain time is used and no compensation applies.
                constexpr double kCompensationFrames = 128.0;
                if (feedback > 0.0) {
                    state->wetDelayFrames = std::max(kCompensationFrames, timeFrames - kCompensationFrames);
                    state->loopDelayFrames = state->wetDelayFrames + kCompensationFrames;
                } else {
                    state->wetDelayFrames = timeFrames;
                    state->loopDelayFrames = timeFrames;
                }
                // M2.5-05e: capacity is the module's maximum delay time, not
                // this plan's tap. `sampleRate` frames is 1000 ms by
                // construction (the public range) plus two frames for the
                // interpolated neighbour of a tap at the ring boundary. At
                // 48 kHz that is 48 002 float samples per channel (192 008 B
                // mono, 384 016 B stereo); a compatible swap between any two
                // legal delay times can therefore carry the full history.
                state->maxDelayFrames = static_cast<int>(std::ceil(kDelayMaxTimeMs * sampleRateDouble / 1000.0)) + 2;
                state->feedback = static_cast<float>(feedback);
                state->wet = static_cast<float>(wet);
                state->lines.resize(static_cast<size_t>(state->channels));
                for (auto& line : state->lines) line.assign(static_cast<size_t>(state->maxDelayFrames), 0.0f);
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kDelayVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize delay node");
                info.node = state;
                break;
            }
            case Kind::Reverb: {
                auto* state = allocateNode<ConvolverNode>(*plan);
                state->channels = spec.inputChannels;
                state->mode = 0;
                double tailSeconds = 0.0, wet = 0.0;
                requireParameter(spec, "tailSeconds", tailSeconds);
                requireParameter(spec, "wet", wet);
                state->wet = static_cast<float>(wet);
                const std::vector<float> impulse = buildReverbImpulse(
                    plan->seed, spec.id, tailSeconds, plan->sampleRate);
                state->bank.build(impulse, spec.inputChannels, plan->blockFrames);
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kConvolverVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize reverb node");
                info.node = state;
                break;
            }
            case Kind::ModalResonator: {
                auto* state = allocateNode<ConvolverNode>(*plan);
                state->channels = spec.inputChannels;
                state->mode = 1;
                double frequency = 0.0, decaySeconds = 0.0, gain = 0.0;
                requireParameter(spec, "frequency", frequency);
                requireParameter(spec, "decay", decaySeconds);
                requireParameter(spec, "gain", gain);
                state->gain = static_cast<float>(gain);
                const std::vector<float> impulse = buildModalImpulse(
                    frequency, decaySeconds, plan->sampleRate);
                state->bank.build(impulse, spec.inputChannels, plan->blockFrames);
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kConvolverVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize modal-resonator node");
                info.node = state;
                break;
            }
            case Kind::Compressor: {
                auto* state = allocateNode<CompressorNode>(*plan);
                state->channels = spec.inputChannels;
                double threshold = 0.0, ratio = 0.0;
                requireParameter(spec, "threshold", threshold);
                requireParameter(spec, "ratio", ratio);
                state->threshold = static_cast<float>(threshold);
                state->ratio = static_cast<float>(ratio);
                state->compressor.configure(spec.inputChannels, static_cast<float>(sampleRate),
                    state->threshold, 0.0f, state->ratio, 0.003f, 0.1f);
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kCompressorVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize compressor node");
                info.node = state;
                break;
            }
            case Kind::Limiter: {
                auto* state = allocateNode<LimiterNode>(*plan);
                state->channels = spec.inputChannels;
                double ceilingDb = 0.0;
                requireParameter(spec, "ceiling", ceilingDb);
                state->ceilingDb = static_cast<float>(ceilingDb);
                const double ceilingLinear = std::pow(10.0, ceilingDb / 20.0);
                state->ceilingLinear = static_cast<float>(ceilingLinear);
                for (int index = 0; index < 4096; ++index) {
                    const double input = static_cast<double>(index) * 2.0 / 4095.0 - 1.0;
                    state->curve[static_cast<size_t>(index)] = static_cast<float>(
                        std::max(-ceilingLinear, std::min(ceilingLinear, input)));
                }
                state->compressor.configure(spec.inputChannels, static_cast<float>(sampleRate),
                    state->ceilingDb, 0.0f, 20.0f, 0.001f, 0.05f);
                state->compressed.assign(
                    static_cast<size_t>(plan->blockFrames) * static_cast<size_t>(spec.inputChannels), 0.0f);
                inputs = {static_cast<ma_uint32>(spec.inputChannels)};
                info.inputBusChannels = {spec.inputChannels};
                info.portBus["audioIn"] = 0;
                if (!initNode(*plan, state, &kLimiterVtable, inputs, outputs)) return fail("INTERNAL", "failed to initialize limiter node");
                info.node = state;
                break;
            }
            default:
                return fail("UNSUPPORTED_CAPABILITY", "No renderer for " + spec.moduleId + "@" + spec.version + ".");
        }
        if (info.node != nullptr) {
            plan->records.push_back({spec.id, spec.moduleId, spec.version, spec.kind, info.node});
        }
    }
    return true;
}

bool CompileContext::attach() {
    struct AudioLink {
        int connectionIndex = -1;
        int fromNode = -1;
        int toNode = -1;
        int toBus = 0;
    };
    struct ControlLink {
        int connectionIndex = -1;
        int fromNode = -1;
        int toNode = -1;
        int toBus = 0;
    };
    std::vector<AudioLink> audioLinks;
    std::vector<ControlLink> controlLinks;
    for (int node : neededOrder) {
        NodeSpec& spec = nodes[static_cast<size_t>(node)];
        for (int connectionIndex : incoming[static_cast<size_t>(node)]) {
            const ConnectionSpec& connection = connections[static_cast<size_t>(connectionIndex)];
            const NodeSpec& from = nodes[static_cast<size_t>(connection.from)];
            if (connection.toPort == "modulationIn") {
                controlLinks.push_back({connectionIndex, connection.from, node, 1});
                continue;
            }
            const RuntimeNode& target = runtime[static_cast<size_t>(node)];
            auto port = target.portBus.find(connection.toPort);
            if (port == target.portBus.end()) continue;  // event input: compiled into a schedule
            if (from.outputChannels > 0) {
                audioLinks.push_back({connectionIndex, connection.from, node, port->second});
            }
        }
    }

    // Group audio consumers per source node, then fan out with an explicit
    // splitter node: a miniaudio output bus can only attach to one input bus.
    std::vector<std::vector<int>> audioGroups(nodes.size());
    for (size_t index = 0; index < audioLinks.size(); ++index) {
        audioGroups[static_cast<size_t>(audioLinks[index].fromNode)].push_back(static_cast<int>(index));
    }
    struct Producer {
        BaseNode* node = nullptr;
        int outputs = 0;
    };
    std::vector<Producer> audioProducers(nodes.size());
    for (int node : neededOrder) {
        const NodeSpec& spec = nodes[static_cast<size_t>(node)];
        if (spec.outputChannels <= 0) continue;
        if (spec.kind == Kind::Lfo || spec.kind == Kind::EventSource) continue;  // control/event only
        std::vector<int>& group = audioGroups[static_cast<size_t>(node)];
        const bool isOutput = node == outputNode;
        size_t consumerCount = group.size() + (isOutput ? 1u : 0u);
        if (consumerCount == 0) {
            return fail("INTERNAL", "prepared node " + spec.id + " does not reach the output");
        }
        if (consumerCount == 1 && !isOutput) {
            audioProducers[static_cast<size_t>(node)] = {runtime[static_cast<size_t>(node)].node, 1};
            continue;
        }
        auto* split = allocateNode<SplitNode>(*plan);
        split->channels = spec.outputChannels;
        split->outputs = static_cast<int>(consumerCount);
        std::vector<ma_uint32> outputChannels;
        outputChannels.reserve(consumerCount);
        for (size_t index = 0; index < consumerCount; ++index) outputChannels.push_back(static_cast<ma_uint32>(spec.outputChannels));
        const std::vector<ma_uint32> inputChannels{static_cast<ma_uint32>(spec.outputChannels)};
        if (!initNode(*plan, split, &kSplitVtable, inputChannels, outputChannels)) {
            return fail("INTERNAL", "failed to initialize splitter node");
        }
        if (ma_node_attach_output_bus(&runtime[static_cast<size_t>(node)].node->base, 0, &split->base, 0) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach splitter input");
        }
        audioProducers[static_cast<size_t>(node)] = {split, static_cast<int>(consumerCount)};
        ++plan->helperNodes;
    }
    for (size_t index = 0; index < audioLinks.size(); ++index) {
        AudioLink& link = audioLinks[index];
        const NodeSpec& from = nodes[static_cast<size_t>(link.fromNode)];
        const NodeSpec& to = nodes[static_cast<size_t>(link.toNode)];
        const std::vector<int>& group = audioGroups[static_cast<size_t>(link.fromNode)];
        int outputIndex = 0;
        for (size_t position = 0; position < group.size(); ++position) {
            if (group[position] == static_cast<int>(index)) { outputIndex = static_cast<int>(position); break; }
        }
        Producer& producer = audioProducers[static_cast<size_t>(link.fromNode)];
        BaseNode* producerNode = producer.node != nullptr ? producer.node : runtime[static_cast<size_t>(link.fromNode)].node;
        if (producer.outputs > 1) outputIndex = static_cast<int>(outputIndex);
        else outputIndex = 0;
        if (ma_node_attach_output_bus(&producerNode->base, static_cast<ma_uint32>(outputIndex),
                &runtime[static_cast<size_t>(link.toNode)].node->base, static_cast<ma_uint32>(link.toBus)) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach " + from.id + " -> " + to.id);
        }
    }

    // Control fan-out: an LFO output also attaches to exactly one input bus.
    std::vector<std::vector<int>> controlGroups(nodes.size());
    for (size_t index = 0; index < controlLinks.size(); ++index) {
        controlGroups[static_cast<size_t>(controlLinks[index].fromNode)].push_back(static_cast<int>(index));
    }
    std::vector<Producer> controlProducers(nodes.size());
    for (int node : neededOrder) {
        const NodeSpec& spec = nodes[static_cast<size_t>(node)];
        if (spec.kind != Kind::Lfo) continue;
        std::vector<int>& group = controlGroups[static_cast<size_t>(node)];
        if (group.empty()) return fail("INTERNAL", "prepared LFO " + spec.id + " has no modulation target");
        if (group.size() == 1) {
            controlProducers[static_cast<size_t>(node)] = {runtime[static_cast<size_t>(node)].node, 1};
            continue;
        }
        auto* split = allocateNode<SplitNode>(*plan);
        split->channels = 1;
        split->outputs = static_cast<int>(group.size());
        std::vector<ma_uint32> outputChannels(group.size(), 1u);
        const std::vector<ma_uint32> inputChannels{1u};
        if (!initNode(*plan, split, &kSplitVtable, inputChannels, outputChannels)) {
            return fail("INTERNAL", "failed to initialize control splitter");
        }
        if (ma_node_attach_output_bus(&runtime[static_cast<size_t>(node)].node->base, 0, &split->base, 0) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach control splitter input");
        }
        controlProducers[static_cast<size_t>(node)] = {split, static_cast<int>(group.size())};
        ++plan->helperNodes;
    }
    for (size_t index = 0; index < controlLinks.size(); ++index) {
        ControlLink& link = controlLinks[index];
        const NodeSpec& from = nodes[static_cast<size_t>(link.fromNode)];
        const NodeSpec& to = nodes[static_cast<size_t>(link.toNode)];
        const std::vector<int>& group = controlGroups[static_cast<size_t>(link.fromNode)];
        int outputIndex = 0;
        for (size_t position = 0; position < group.size(); ++position) {
            if (group[position] == static_cast<int>(index)) { outputIndex = static_cast<int>(position); break; }
        }
        Producer& producer = controlProducers[static_cast<size_t>(link.fromNode)];
        BaseNode* producerNode = producer.node != nullptr ? producer.node : runtime[static_cast<size_t>(link.fromNode)].node;
        if (producer.outputs <= 1) outputIndex = 0;
        if (ma_node_attach_output_bus(&producerNode->base, static_cast<ma_uint32>(outputIndex),
                &runtime[static_cast<size_t>(link.toNode)].node->base, static_cast<ma_uint32>(link.toBus)) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach control " + from.id + " -> " + to.id);
        }
    }

    // Final stage: convert the root output to the plan's channel count when
    // needed, then attach to the graph endpoint.
    const NodeSpec& root = nodes[static_cast<size_t>(outputNode)];
    Producer& rootProducer = audioProducers[static_cast<size_t>(outputNode)];
    BaseNode* rootNode = rootProducer.node != nullptr ? rootProducer.node : runtime[static_cast<size_t>(outputNode)].node;
    ma_uint32 rootOutputIndex = 0;
    {
        std::vector<int>& group = audioGroups[static_cast<size_t>(outputNode)];
        if (!group.empty()) rootOutputIndex = static_cast<ma_uint32>(group.size());
    }
    if (root.outputChannels != plan->channels) {
        auto* convert = allocateNode<ConvertNode>(*plan);
        convert->inputChannels = root.outputChannels;
        convert->outputChannels = plan->channels;
        const std::vector<ma_uint32> inputChannels{static_cast<ma_uint32>(root.outputChannels)};
        const std::vector<ma_uint32> outputChannels{static_cast<ma_uint32>(plan->channels)};
        if (!initNode(*plan, convert, &kConvertVtable, inputChannels, outputChannels)) {
            return fail("INTERNAL", "failed to initialize output converter");
        }
        if (ma_node_attach_output_bus(&rootNode->base, rootOutputIndex, &convert->base, 0) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach output converter");
        }
        if (ma_node_attach_output_bus(&convert->base, 0, ma_node_graph_get_endpoint(&plan->graph), 0) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach graph endpoint");
        }
        ++plan->helperNodes;
    } else {
        if (ma_node_attach_output_bus(&rootNode->base, rootOutputIndex, ma_node_graph_get_endpoint(&plan->graph), 0) != MA_SUCCESS) {
            return fail("INTERNAL", "failed to attach graph endpoint");
        }
    }
    return true;
}

bool compilePlan(const Json& root, Plan& plan) {
    CompileContext context;
    context.plan = &plan;
    if (!root.isObject()) return context.fail("INVALID_SCHEMA", "plan must be a JSON object");

    std::string schemaVersion;
    if (!jsonString(root.find("schemaVersion"), schemaVersion) || schemaVersion != "anae-native-plan/1") {
        return context.fail("INVALID_SCHEMA", "plan schemaVersion must be \"anae-native-plan/1\"");
    }
    const Json* graphJson = root.find("graph");
    if (graphJson == nullptr || !graphJson->isObject()) return context.fail("INVALID_SCHEMA", "plan.graph must be an object");
    context.graph = graphJson;
    std::string graphSchema;
    if (!jsonString(graphJson->find("schemaVersion"), graphSchema) || graphSchema != "0.2.0") {
        return context.fail("INVALID_SCHEMA", "plan.graph.schemaVersion must be \"0.2.0\"");
    }

    long long sampleRate = 0, blockFrames = 0, channels = 0, frames = 0;
    if (!jsonInteger(root.find("sampleRate"), sampleRate) || sampleRate < 1000 || sampleRate > 768000)
        return context.fail("INVALID_GRAPH", "plan.sampleRate must be an integer from 1000 to 768000");
    if (!jsonInteger(root.find("blockFrames"), blockFrames) || blockFrames < 1 || blockFrames > 8192)
        return context.fail("INVALID_GRAPH", "plan.blockFrames must be an integer from 1 to 8192");
    if (!jsonInteger(root.find("channels"), channels) || (channels != 1 && channels != 2))
        return context.fail("INVALID_GRAPH", "plan.channels must be 1 or 2");
    if (!jsonInteger(root.find("frames"), frames) || frames < 1 || frames > 100000000LL)
        return context.fail("INVALID_GRAPH", "plan.frames must be a positive integer");
    plan.sampleRate = static_cast<int>(sampleRate);
    plan.blockFrames = static_cast<int>(blockFrames);
    plan.channels = static_cast<int>(channels);
    plan.frames = frames;

    bool seedPresent = false;
    long long seed = 0;
    const Json* seedJson = root.find("seed");
    if (seedJson == nullptr) seedJson = graphJson->find("seed");
    if (seedJson == nullptr || !jsonInteger(seedJson, seed) || seed < 0 || seed > 0xFFFFFFFFll) {
        return context.fail("INVALID_GRAPH", "plan needs an integer seed in [0, 2^32-1]");
    }
    seedPresent = true;
    (void)seedPresent;
    plan.seed = static_cast<unsigned>(seed);

    // Assets.
    if (const Json* assets = root.find("assets"); assets != nullptr) {
        if (!assets->isArray()) return context.fail("INVALID_GRAPH", "plan.assets must be an array");
        for (const Json& assetJson : assets->items) {
            if (!assetJson.isObject()) return context.fail("INVALID_GRAPH", "asset must be an object");
            Asset asset;
            long long handle = 0, assetRate = 0, assetChannels = 0, assetFrames = 0;
            if (!jsonInteger(assetJson.find("handle"), handle) || handle <= 0)
                return context.fail("INVALID_GRAPH", "asset.handle must be a positive integer");
            if (!jsonInteger(assetJson.find("sampleRate"), assetRate) || assetRate <= 0)
                return context.fail("INVALID_GRAPH", "asset.sampleRate must be positive");
            if (!jsonInteger(assetJson.find("channels"), assetChannels) || (assetChannels != 1 && assetChannels != 2))
                return context.fail("INVALID_GRAPH", "asset.channels must be 1 or 2");
            if (!jsonInteger(assetJson.find("frames"), assetFrames) || assetFrames < 0)
                return context.fail("INVALID_GRAPH", "asset.frames must be non-negative");
            std::string pcmBase64;
            if (!jsonString(assetJson.find("pcmBase64"), pcmBase64))
                return context.fail("INVALID_GRAPH", "asset.pcmBase64 must be a string");
            std::vector<unsigned char> bytes;
            std::string decodeError;
            if (!decodeBase64(pcmBase64, bytes, decodeError))
                return context.fail("INVALID_GRAPH", "asset " + std::to_string(handle) + " has invalid pcmBase64: " + decodeError);
            const size_t expected = static_cast<size_t>(assetFrames) * static_cast<size_t>(assetChannels) * sizeof(float);
            if (bytes.size() != expected)
                return context.fail("INVALID_GRAPH", "asset " + std::to_string(handle) + " PCM byte length does not match frames*channels*4");
            for (const Asset& existing : plan.assets)
                if (existing.handle == handle) return context.fail("INVALID_GRAPH", "duplicate asset handle");
            asset.handle = handle;
            asset.sampleRate = static_cast<int>(assetRate);
            asset.channels = static_cast<int>(assetChannels);
            asset.frames = assetFrames;
            asset.pcm.resize(static_cast<size_t>(assetFrames) * static_cast<size_t>(assetChannels));
            if (!asset.pcm.empty()) std::memcpy(asset.pcm.data(), bytes.data(), bytes.size());
            plan.assets.push_back(std::move(asset));
        }
    }

    // Nodes.
    const Json* nodesJson = graphJson->find("nodes");
    if (nodesJson == nullptr || !nodesJson->isArray() || nodesJson->items.empty())
        return context.fail("INVALID_GRAPH", "plan.graph.nodes must be a non-empty array");
    context.nodes.reserve(nodesJson->items.size());
    for (const Json& nodeJson : nodesJson->items) {
        if (!nodeJson.isObject()) return context.fail("INVALID_GRAPH", "graph node must be an object");
        NodeSpec spec;
        std::string id, moduleId, version;
        if (!jsonString(nodeJson.find("id"), id) || id.empty())
            return context.fail("INVALID_GRAPH", "graph node id must be a non-empty string");
        if (!jsonString(nodeJson.find("moduleId"), moduleId))
            return context.fail("INVALID_GRAPH", "node " + id + " moduleId must be a string");
        if (!jsonString(nodeJson.find("moduleVersion"), version))
            return context.fail("INVALID_GRAPH", "node " + id + " moduleVersion must be a string");
        spec.id = id;
        spec.moduleId = moduleId;
        spec.version = version;
        if (context.nodeIndex.count(spec.id) != 0)
            return context.fail("INVALID_GRAPH", "duplicate node id " + spec.id);
        if (!context.validateModuleForNode(spec)) return false;
        if (const Json* parameters = nodeJson.find("parameters"); parameters != nullptr) {
            if (!parameters->isObject()) return context.fail("INVALID_GRAPH", "node " + spec.id + " parameters must be an object");
            for (const auto& field : parameters->fields) {
                double value = 0.0;
                if (!jsonNumber(&field.second, value))
                    return context.fail("INVALID_GRAPH", "node " + spec.id + " parameter '" + field.first + "' must be a number");
                spec.parameters[field.first] = value;
            }
        }
        if (const Json* envelopes = nodeJson.find("envelopes"); envelopes != nullptr) {
            if (!envelopes->isObject()) return context.fail("INVALID_GRAPH", "node " + spec.id + " envelopes must be an object");
            for (const auto& field : envelopes->fields) {
                if (!field.second.isArray() || field.second.items.empty())
                    return context.fail("INVALID_GRAPH", "node " + spec.id + " envelope '" + field.first + "' must be a non-empty array");
                std::vector<std::pair<double, double>> points;
                double previousTime = -1.0;
                for (const Json& item : field.second.items) {
                    if (!item.isObject()) return context.fail("INVALID_GRAPH", "envelope points must be objects");
                    double timeSeconds = 0.0, pointValue = 0.0;
                    if (!jsonNumber(item.find("timeSeconds"), timeSeconds) || !jsonNumber(item.find("value"), pointValue))
                        return context.fail("INVALID_GRAPH", "node " + spec.id + " envelope '" + field.first + "' needs numeric time and value");
                    if (timeSeconds < 0.0) return context.fail("INVALID_GRAPH", "envelope time must not be negative");
                    if (timeSeconds < previousTime) return context.fail("INVALID_GRAPH", "envelope times must be ascending");
                    previousTime = timeSeconds;
                    points.emplace_back(timeSeconds, pointValue);
                }
                spec.envelopes[field.first] = std::move(points);
            }
        }
        context.nodeIndex[spec.id] = static_cast<int>(context.nodes.size());
        context.nodes.push_back(std::move(spec));
    }

    // Connections.
    context.connections.clear();
    if (const Json* connectionsJson = graphJson->find("connections"); connectionsJson != nullptr) {
        if (!connectionsJson->isArray()) return context.fail("INVALID_GRAPH", "plan.graph.connections must be an array");
        for (const Json& connectionJson : connectionsJson->items) {
            if (!connectionJson.isObject()) return context.fail("INVALID_GRAPH", "graph connection must be an object");
            ConnectionSpec connection;
            if (const Json* id = connectionJson.find("id"); id != nullptr && !jsonString(id, connection.id))
                return context.fail("INVALID_GRAPH", "connection id must be a string");
            const Json* from = connectionJson.find("from");
            const Json* to = connectionJson.find("to");
            if (from == nullptr || to == nullptr || !from->isObject() || !to->isObject())
                return context.fail("INVALID_GRAPH", "connection needs from/to endpoints");
            if (!jsonString(from->find("nodeId"), connection.fromNodeId) || !jsonString(from->find("portId"), connection.fromPort))
                return context.fail("INVALID_GRAPH", "connection.from needs string nodeId and portId");
            if (!jsonString(to->find("nodeId"), connection.toNodeId) || !jsonString(to->find("portId"), connection.toPort))
                return context.fail("INVALID_GRAPH", "connection.to needs string nodeId and portId");
            connection.from = context.nodeId(connection.fromNodeId);
            connection.to = context.nodeId(connection.toNodeId);
            if (connection.from < 0) return context.fail("INVALID_GRAPH", "connection references missing node " + connection.fromNodeId);
            if (connection.to < 0) return context.fail("INVALID_GRAPH", "connection references missing node " + connection.toNodeId);
            context.connections.push_back(std::move(connection));
        }
    }
    context.incoming.assign(context.nodes.size(), {});
    for (size_t index = 0; index < context.connections.size(); ++index) {
        const ConnectionSpec& connection = context.connections[index];
        context.incoming[static_cast<size_t>(connection.to)].push_back(static_cast<int>(index));
    }

    // Output endpoint.
    const Json* outputJson = graphJson->find("output");
    if (outputJson == nullptr || !outputJson->isObject())
        return context.fail("UNSUPPORTED_CAPABILITY", "A mono or stereo audio output is required.");
    std::string outputNodeId, outputPortId;
    if (!jsonString(outputJson->find("nodeId"), outputNodeId) || !jsonString(outputJson->find("portId"), outputPortId))
        return context.fail("INVALID_GRAPH", "graph.output needs nodeId and portId");
    if (outputPortId != "audioOut")
        return context.fail("UNSUPPORTED_CAPABILITY", "A mono or stereo audio output is required.");
    context.outputNode = context.nodeId(outputNodeId);
    if (context.outputNode < 0) return context.fail("INVALID_GRAPH", "graph.output references missing node " + outputNodeId);

    // Reachability: everything that feeds the output must be prepared.
    context.needed.assign(context.nodes.size(), 0);
    context.needed[static_cast<size_t>(context.outputNode)] = 1;
    context.neededOrder.clear();
    {
        std::vector<int> stack{context.outputNode};
        while (!stack.empty()) {
            const int node = stack.back();
            stack.pop_back();
            context.neededOrder.push_back(node);
            for (int connectionIndex : context.incoming[static_cast<size_t>(node)]) {
                const int from = context.connections[static_cast<size_t>(connectionIndex)].from;
                if (!context.needed[static_cast<size_t>(from)]) {
                    context.needed[static_cast<size_t>(from)] = 1;
                    stack.push_back(from);
                }
            }
        }
        // Stable execution order: plan order for prepared nodes.
        std::vector<int> ordered;
        for (size_t index = 0; index < context.needed.size(); ++index)
            if (context.needed[index]) ordered.push_back(static_cast<int>(index));
        context.neededOrder = ordered;
        for (int node : context.neededOrder) context.nodes[static_cast<size_t>(node)].needed = true;
    }

    // Validate parameters for every prepared node (also draft modules that are
    // not reachable still fail loudly instead of being ignored).
    for (NodeSpec& spec : context.nodes) {
        if (!spec.needed) {
            // Unused nodes still must be a supported module/version.
            ModuleInfo info;
            std::string error;
            if (!describeModule(spec.moduleId, spec.version, info, error)) {
                if (error.rfind("UNSUPPORTED_CAPABILITY", 0) == 0)
                    return context.fail("UNSUPPORTED_CAPABILITY", error.substr(std::strlen("UNSUPPORTED_CAPABILITY: ")));
                return context.fail("UNKNOWN_MODULE", error.substr(std::strlen("UNKNOWN_MODULE: ")));
            }
            continue;
        }
        if (!context.validateParameters(spec)) return false;
        if (spec.kind == Kind::EventSource && !context.compileEventSource(spec)) return false;
    }

    // Connection validation + channel resolution (audio graph forward pass).
    context.resolveState.assign(context.nodes.size(), 0);
    for (int node : context.neededOrder) {
        if (context.resolveOutChannels(node) < 0) return false;
    }
    for (int node : context.neededOrder) {
        for (int connectionIndex : context.incoming[static_cast<size_t>(node)]) {
            const ConnectionSpec& connection = context.connections[static_cast<size_t>(connectionIndex)];
            if (!context.validateConnectionToNode(connection)) return false;
        }
    }
    for (int node : context.neededOrder) {
        NodeSpec& spec = context.nodes[static_cast<size_t>(node)];
        if (spec.kind == Kind::Gate && !context.compileGateSchedule(spec)) return false;
        if (spec.kind == Kind::SamplePlayer && spec.versionNumber == 200) {
            const Asset& asset = plan.assets[static_cast<size_t>(spec.assetIndex)];
            if (!context.compileSampleSchedule(spec, asset)) return false;
        }
    }

    plan.preparedNodes = static_cast<unsigned>(context.neededOrder.size());
    {
        unsigned compiledConnections = 0;
        for (const ConnectionSpec& connection : context.connections)
            if (context.needed[static_cast<size_t>(connection.to)]) ++compiledConnections;
        plan.preparedConnections = compiledConnections;
    }

    ma_node_graph_config graphConfig = ma_node_graph_config_init(static_cast<ma_uint32>(plan.channels));
    if (ma_node_graph_init(&graphConfig, &kAllocator, &plan.graph) != MA_SUCCESS) {
        return context.fail("INTERNAL", "failed to initialize the miniaudio node graph");
    }
    plan.graphInitialized = true;
    context.runtime.resize(context.nodes.size());
    if (!context.buildRuntime()) return false;
    if (!context.attach()) return false;
    return true;
}

// ---------------------------------------------------------------------------
// Engine.
// ---------------------------------------------------------------------------

struct Engine {
    std::unique_ptr<Plan> active;
    std::atomic<Plan*> pending{nullptr};
    std::atomic<Plan*> retired{nullptr};
    std::atomic<unsigned> swapsPublished{0};
    int sampleRate = 48000;
    int channels = 1;
    int blockFrames = 128;
    // Duration of the published plan. `create` sets it; every successful
    // `ane_engine_swap` updates it before returning, while a rejected swap
    // leaves it untouched. The render path reads it once per call and derives
    // the tail fade and the past-the-end silence from the engine-global playback
    // position (`renderedFrames`), so a swap applies the new duration at the
    // current position instead of the position at creation time.
    long long totalFrames = 0;
    long long renderedFrames = 0;
    unsigned blocks = 0;
    unsigned overBudget = 0;
    double maxBlockUs = 0.0;
    double budgetUs = 0.0;
    unsigned renderAllocationsTotal = 0;
    std::vector<float> scratch;

    ~Engine() {
        if (Plan* plan = pending.exchange(nullptr)) delete plan;
        if (Plan* plan = retired.exchange(nullptr)) delete plan;
    }
};

bool parsePlanText(const char* data, size_t length, Plan& plan) {
    Json root;
    JsonParser parser(data, length);
    std::string parseError;
    if (!parser.parse(root, parseError)) {
        setError("INVALID_SCHEMA", "plan is not valid JSON: " + parseError);
        return false;
    }
    return compilePlan(root, plan);
}

// ---------------------------------------------------------------------------
// Swap state takeover.
//
// `ane_engine_swap` builds the replacement plan in full and then copies the
// render state of every node whose plan identity (node id + moduleId@version)
// also exists in the previous plan, before publishing it. Only the control side
// runs this; the render path never sees the old plan.
// ---------------------------------------------------------------------------

void copyCompatibleNodeState(const PlanNodeRecord& from, const PlanNodeRecord& to) {
    switch (from.kind) {
        case Kind::Sine:
        case Kind::Triangle:
        case Kind::Square:
        case Kind::Sawtooth: {
            const auto& source = *reinterpret_cast<const OscNode*>(from.node);
            auto& target = *reinterpret_cast<OscNode*>(to.node);
            target.phase = source.phase;
            target.virtualReadIndex = source.virtualReadIndex;
            target.localFrame = source.localFrame;
            break;
        }
        case Kind::Fm: {
            const auto& source = *reinterpret_cast<const FmNode*>(from.node);
            auto& target = *reinterpret_cast<FmNode*>(to.node);
            target.carrierPhase = source.carrierPhase;
            target.modPhase = source.modPhase;
            target.localFrame = source.localFrame;
            break;
        }
        case Kind::WhiteNoise:
        case Kind::PinkNoise:
        case Kind::NoiseBurst: {
            const auto& source = *reinterpret_cast<const NoiseNode*>(from.node);
            auto& target = *reinterpret_cast<NoiseNode*>(to.node);
            target.rng.state = source.rng.state;
            target.index = source.index;
            target.b0 = source.b0;
            target.b1 = source.b1;
            target.b2 = source.b2;
            target.b3 = source.b3;
            target.b4 = source.b4;
            target.b5 = source.b5;
            target.b6 = source.b6;
            break;
        }
        case Kind::SamplePlayer: {
            const auto& source = *reinterpret_cast<const SampleNode*>(from.node);
            auto& target = *reinterpret_cast<SampleNode*>(to.node);
            target.localFrame = source.localFrame;
            const size_t voiceCount = target.voices.size();
            target.nextVoice = std::min(source.nextVoice, voiceCount);
            if (source.activeVoice >= 0 && static_cast<size_t>(source.activeVoice) < voiceCount)
                target.activeVoice = source.activeVoice;
            else
                target.activeVoice = -1;
            break;
        }
        case Kind::Gain: {
            const auto& source = *reinterpret_cast<const GainNode*>(from.node);
            auto& target = *reinterpret_cast<GainNode*>(to.node);
            target.localFrame = source.localFrame;
            break;
        }
        case Kind::Gate: {
            const auto& source = *reinterpret_cast<const GateNode*>(from.node);
            auto& target = *reinterpret_cast<GateNode*>(to.node);
            target.localFrame = source.localFrame;
            // Recompute the event cursor from the carried frame so a changed
            // event table still applies at the right boundary sample.
            size_t next = 0;
            bool open = false;
            while (next < target.events.size() && target.events[next].frame <= source.localFrame) {
                open = target.events[next].open;
                ++next;
            }
            target.nextEvent = next;
            target.open = open;
            break;
        }
        case Kind::Lfo: {
            const auto& source = *reinterpret_cast<const LfoNode*>(from.node);
            auto& target = *reinterpret_cast<LfoNode*>(to.node);
            target.phase = source.phase;
            target.localFrame = source.localFrame;
            break;
        }
        case Kind::Lowpass:
        case Kind::Highpass:
        case Kind::Bandpass:
        case Kind::Notch:
        case Kind::ParametricEq: {
            const auto& source = *reinterpret_cast<const FilterNode*>(from.node);
            auto& target = *reinterpret_cast<FilterNode*>(to.node);
            target.localFrame = source.localFrame;
            // Coefficients stay those of the new plan (a changed frequency must
            // take effect at the boundary); only the biquad history is carried.
            target.x1 = source.x1;
            target.x2 = source.x2;
            target.y1 = source.y1;
            target.y2 = source.y2;
            break;
        }
        case Kind::Distortion:
        case Kind::Saturation: {
            // Carry the 4x oversampling history per channel (both half-band
            // stages and both FIR histories) so a swap keeps the reference
            // host's group delay and filter state continuous.
            const auto& source = *reinterpret_cast<const DriveNode*>(from.node);
            auto& target = *reinterpret_cast<DriveNode*>(to.node);
            const size_t channels = std::min(target.chains.size(), source.chains.size());
            for (size_t channel = 0; channel < channels; ++channel)
                target.chains[channel] = source.chains[channel];
            break;
        }
        case Kind::Delay: {
            const auto& source = *reinterpret_cast<const DelayNode*>(from.node);
            auto& target = *reinterpret_cast<DelayNode*>(to.node);
            const int newSize = target.maxDelayFrames;
            const int oldSize = source.maxDelayFrames;
            if (newSize == oldSize && !target.lines.empty() && !source.lines.empty()) {
                // M2.5-05e: both plans allocate the ring for the module's
                // maximum legal time, so a compatible swap - including a
                // lengthening one - copies the entire history instead of only
                // the part the old tap could address.
                for (size_t channel = 0; channel < target.lines.size() && channel < source.lines.size(); ++channel)
                    target.lines[channel] = source.lines[channel];
                target.writeIndex = source.writeIndex % newSize;
            } else {
                // Defensive fallback (a capacity change could only come from a
                // future module range): map the newest samples one by one.
                const int newWrite = newSize > 0 ? source.writeIndex % newSize : 0;
                for (size_t channel = 0; channel < target.lines.size() && channel < source.lines.size(); ++channel) {
                    const std::vector<float>& oldLine = source.lines[channel];
                    std::vector<float>& newLine = target.lines[channel];
                    const int copyCount = std::min(static_cast<int>(oldLine.size()), newSize);
                    for (int back = 0; back < copyCount; ++back) {
                        const int oldIndex = ((source.writeIndex - back) % oldSize + oldSize) % oldSize;
                        const int newIndex = ((newWrite - back) % newSize + newSize) % newSize;
                        newLine[static_cast<size_t>(newIndex)] = oldLine[static_cast<size_t>(oldIndex)];
                    }
                }
                target.writeIndex = newWrite;
            }
            break;
        }
        case Kind::Reverb:
        case Kind::ModalResonator: {
            const auto& source = *reinterpret_cast<const ConvolverNode*>(from.node);
            auto& target = *reinterpret_cast<ConvolverNode*>(to.node);
            target.bank.copyState(source.bank);
            break;
        }
        case Kind::Compressor: {
            const auto& source = *reinterpret_cast<const CompressorNode*>(from.node);
            auto& target = *reinterpret_cast<CompressorNode*>(to.node);
            target.compressor.copyState(source.compressor);
            break;
        }
        case Kind::Limiter: {
            const auto& source = *reinterpret_cast<const LimiterNode*>(from.node);
            auto& target = *reinterpret_cast<LimiterNode*>(to.node);
            target.compressor.copyState(source.compressor);
            break;
        }
        default:
            break;
    }
}

void transferCompatibleState(const Plan& source, Plan& target) {
    for (const PlanNodeRecord& targetRecord : target.records) {
        const PlanNodeRecord* match = nullptr;
        for (const PlanNodeRecord& sourceRecord : source.records) {
            if (sourceRecord.id == targetRecord.id
                && sourceRecord.moduleId == targetRecord.moduleId
                && sourceRecord.version == targetRecord.version
                && sourceRecord.kind == targetRecord.kind) {
                match = &sourceRecord;
                break;
            }
        }
        if (match != nullptr) copyCompatibleNodeState(*match, targetRecord);
    }
}

}  // namespace

// ---------------------------------------------------------------------------
// C ABI
// ---------------------------------------------------------------------------

extern "C" {

ANE_EXPORT("ane_engine_create")
void* ane_engine_create(const char* plan_json, size_t length) {
    clearError();
    if (plan_json == nullptr || length == 0) {
        setError("INVALID_SCHEMA", "the prepared plan is empty");
        return nullptr;
    }
    auto engine = std::make_unique<Engine>();
    auto plan = std::make_unique<Plan>();
    if (!parsePlanText(plan_json, length, *plan)) return nullptr;
    engine->sampleRate = plan->sampleRate;
    engine->channels = plan->channels;
    engine->blockFrames = plan->blockFrames;
    engine->totalFrames = plan->frames;
    engine->budgetUs = static_cast<double>(plan->blockFrames) * 1.0e6 / static_cast<double>(plan->sampleRate);
    engine->scratch.assign(static_cast<size_t>(plan->blockFrames) * static_cast<size_t>(plan->channels), 0.0f);
    engine->active = std::move(plan);
    return engine.release();
}

ANE_EXPORT("ane_engine_render")
int ane_engine_render(void* enginePointer, float* out, int frames) {
    if (enginePointer == nullptr || out == nullptr) return -1;
    Engine& engine = *static_cast<Engine*>(enginePointer);
    if (frames <= 0) return -2;
    if (frames > engine.blockFrames) return -3;
    if (!engine.active) return -4;

    if (Plan* next = engine.pending.exchange(nullptr, std::memory_order_acq_rel)) {
        Plan* previous = engine.active.release();
        engine.active.reset(next);
        if (previous != nullptr) engine.retired.store(previous, std::memory_order_release);
    }

    const size_t sampleCount = static_cast<size_t>(frames) * static_cast<size_t>(engine.channels);
    const long long total = engine.totalFrames;
    const long long startFrame = engine.renderedFrames;
#if ANE_TIMING
    const auto startTime = std::chrono::steady_clock::now();
#endif
    if (startFrame >= total) {
        std::memset(out, 0, sampleCount * sizeof(float));
    } else {
        // The node graph stops at the published end (ABI.md, "Swap duration"):
        // a block that crosses the end advances node state only up to `total`
        // and the rest of the block is silence. This keeps the node state - and
        // therefore the state a later swap inherits - independent of how the
        // host splits its render calls, which is what M2.5-05c requires: a block
        // that straddles the end and a block that starts exactly at the end
        // leave the same oscillator/event/sample cursors behind.
        const long long remainingToEnd = total - startFrame;
        const int graphFrames = remainingToEnd >= static_cast<long long>(frames)
                                    ? frames
                                    : static_cast<int>(remainingToEnd);
        float* scratch = engine.scratch.data();
        ma_uint64 read = 0;
        g_inRender = true;
        g_renderAllocations = 0;
        const ma_result result = ma_node_graph_read_pcm_frames(
            &engine.active->graph, scratch, static_cast<ma_uint32>(graphFrames), &read);
        g_inRender = false;
        engine.renderAllocationsTotal += g_renderAllocations;
        if (result != MA_SUCCESS || read != static_cast<ma_uint64>(graphFrames)) return -4;
        const double fadeFrames = 0.008 * static_cast<double>(engine.sampleRate);
        const int channels = engine.channels;
        for (int frame = 0; frame < frames; ++frame) {
            const size_t base = static_cast<size_t>(frame) * static_cast<size_t>(channels);
            if (frame >= graphFrames) {
                for (int channel = 0; channel < channels; ++channel) out[base + static_cast<size_t>(channel)] = 0.0f;
                continue;
            }
            const long long globalFrame = startFrame + frame;
            double gain = 1.0;
            if (globalFrame <= 0) {
                gain = 0.0;
            } else if (static_cast<double>(globalFrame) < fadeFrames) {
                gain = static_cast<double>(globalFrame) / fadeFrames;
            }
            const double remaining = static_cast<double>(total - globalFrame);
            if (remaining < fadeFrames) {
                const double tail = remaining > 0.0 ? remaining / fadeFrames : 0.0;
                if (tail < gain) gain = tail;
            }
            for (int channel = 0; channel < channels; ++channel) {
                out[base + static_cast<size_t>(channel)] = scratch[base + static_cast<size_t>(channel)]
                    * static_cast<float>(gain);
            }
        }
    }
#if ANE_TIMING
    const double microseconds = std::chrono::duration<double, std::micro>(
        std::chrono::steady_clock::now() - startTime).count();
#else
    const double microseconds = 0.0;
#endif
    ++engine.blocks;
    if (microseconds > engine.budgetUs) ++engine.overBudget;
    if (microseconds > engine.maxBlockUs) engine.maxBlockUs = microseconds;
    engine.renderedFrames += frames;
    return 0;
}

ANE_EXPORT("ane_engine_swap")
int ane_engine_swap(void* enginePointer, const char* plan_json, size_t length) {
    clearError();
    if (enginePointer == nullptr) return -1;
    if (plan_json == nullptr || length == 0) {
        setError("INVALID_SCHEMA", "the prepared plan is empty");
        return -2;
    }
    Engine& engine = *static_cast<Engine*>(enginePointer);
    auto plan = std::make_unique<Plan>();
    if (!parsePlanText(plan_json, length, *plan)) return -2;
    if (plan->sampleRate != engine.sampleRate || plan->channels != engine.channels
        || plan->blockFrames != engine.blockFrames) {
        setError("INVALID_GRAPH", "the swapped plan must keep the same sampleRate, blockFrames and channels");
        return -3;
    }
    // Control-side reclamation. The contract calls swap at a block boundary:
    // the newest prepared plan (a queued swap if present, otherwise the active
    // one) carries the render state. Copy the compatible node state into the
    // replacement before publishing it, then release the replaced plan here.
    Plan* previous = engine.pending.exchange(nullptr, std::memory_order_acq_rel);
    if (previous == nullptr) previous = engine.active.get();
    if (previous != nullptr) transferCompatibleState(*previous, *plan);
    if (previous != nullptr && previous != engine.active.get()) delete previous;
    if (Plan* retiredPlan = engine.retired.exchange(nullptr, std::memory_order_acq_rel)) delete retiredPlan;
    // Publish the replacement and its duration together. The visible point is
    // the successful return of this call: `ane_engine_plan_info` reports the new
    // `frames` immediately, and the next render block (where the pending plan is
    // adopted) uses that duration for the tail fade and the past-the-end silence
    // rule. Playback position is engine-global, so the new duration applies at
    // the current position: lengthening cancels an in-progress tail fade,
    // shortening starts the new tail (or goes straight to silence when the
    // position is already past the new end).
    engine.totalFrames = plan->frames;
    engine.pending.store(plan.release(), std::memory_order_release);
    engine.swapsPublished.fetch_add(1, std::memory_order_acq_rel);
    return 0;
}

ANE_EXPORT("ane_engine_stats")
void ane_engine_stats(void* enginePointer, double* out_stats, int count) {
    if (enginePointer == nullptr || out_stats == nullptr || count <= 0) return;
    Engine& engine = *static_cast<Engine*>(enginePointer);
    double values[6] = {0.0, 0.0, static_cast<double>(engine.blocks), engine.maxBlockUs,
        static_cast<double>(engine.overBudget), static_cast<double>(engine.swapsPublished.load(std::memory_order_acquire))};
    if (engine.active) {
        values[0] = static_cast<double>(engine.active->preparedNodes);
        values[1] = static_cast<double>(engine.active->preparedConnections);
    }
    const int copies = count < 6 ? count : 6;
    for (int index = 0; index < copies; ++index) out_stats[index] = values[index];
}

ANE_EXPORT("ane_engine_destroy")
void ane_engine_destroy(void* enginePointer) {
    delete static_cast<Engine*>(enginePointer);
}

ANE_EXPORT("ane_engine_last_error")
const char* ane_engine_last_error(void) { return g_lastError; }

ANE_EXPORT("ane_alloc")
void* ane_alloc(size_t size) { return std::malloc(size); }

ANE_EXPORT("ane_free")
void ane_free(void* pointer) { std::free(pointer); }

ANE_EXPORT("ane_engine_render_allocations")
unsigned ane_engine_render_allocations(void* enginePointer) {
    if (enginePointer == nullptr) return 0;
    return static_cast<Engine*>(enginePointer)->renderAllocationsTotal;
}

ANE_EXPORT("ane_engine_plan_info")
int ane_engine_plan_info(void* enginePointer, double* out, int count) {
    if (enginePointer == nullptr || out == nullptr || count <= 0) return -1;
    Engine& engine = *static_cast<Engine*>(enginePointer);
    const double values[4] = {static_cast<double>(engine.sampleRate), static_cast<double>(engine.blockFrames),
        static_cast<double>(engine.channels), static_cast<double>(engine.totalFrames)};
    const int copies = count < 4 ? count : 4;
    for (int index = 0; index < copies; ++index) out[index] = values[index];
    return 0;
}

}  // extern "C"


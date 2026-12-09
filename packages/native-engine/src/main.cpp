// ANAE native engine · offline runner.
//
//   anae-native-run <plan.json> <out.wav> [--swap <plan2.json> --swap-block N]
//
// Renders the prepared plan through the native engine, writes a 16-bit PCM WAV
// and prints one JSON line (see packages/native-engine/NATIVE_PLAN.md).
// The control side reads files and owns the engine; the render loop calls only
// ane_engine_render with preallocated buffers.

#include "../include/anae_native.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace {

// ---------------------------------------------------------------------------
// SHA-256 (FIPS 180-4), used for the WAV fingerprint in the report line.
// ---------------------------------------------------------------------------

class Sha256 {
  public:
    Sha256() { reset(); }

    void update(const uint8_t* data, size_t length) {
        for (size_t index = 0; index < length; ++index) {
            block_[blockLength_++] = data[index];
            if (blockLength_ == 64) {
                transform();
                totalBytes_ += 64;
                blockLength_ = 0;
            }
        }
    }

    std::string hexDigest() {
        const uint64_t totalBits = (totalBytes_ + blockLength_) * 8;
        const uint8_t pad = 0x80;
        update(&pad, 1);
        const uint8_t zero = 0x00;
        while (blockLength_ != 56) update(&zero, 1);
        uint8_t lengthBytes[8];
        for (int index = 0; index < 8; ++index) {
            lengthBytes[index] = static_cast<uint8_t>((totalBits >> (56 - 8 * index)) & 0xFF);
        }
        update(lengthBytes, 8);
        static const char* digits = "0123456789abcdef";
        std::string out;
        out.reserve(64);
        for (int index = 0; index < 8; ++index) {
            for (int byte = 3; byte >= 0; --byte) {
                const uint8_t value = static_cast<uint8_t>((state_[index] >> (8 * byte)) & 0xFF);
                out.push_back(digits[value >> 4]);
                out.push_back(digits[value & 0xF]);
            }
        }
        return out;
    }

  private:
    uint32_t state_[8]{};
    uint8_t block_[64]{};
    size_t blockLength_ = 0;
    uint64_t totalBytes_ = 0;

    static uint32_t rotateRight(uint32_t value, unsigned bits) {
        return (value >> bits) | (value << (32 - bits));
    }

    void reset() {
        state_[0] = 0x6a09e667u;
        state_[1] = 0xbb67ae85u;
        state_[2] = 0x3c6ef372u;
        state_[3] = 0xa54ff53au;
        state_[4] = 0x510e527fu;
        state_[5] = 0x9b05688cu;
        state_[6] = 0x1f83d9abu;
        state_[7] = 0x5be0cd19u;
    }

    void transform() {
        static const uint32_t constants[64] = {
            0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u,
            0x923f82a4u, 0xab1c5ed5u, 0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u,
            0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u, 0xe49b69c1u, 0xefbe4786u,
            0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
            0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u,
            0x06ca6351u, 0x14292967u, 0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u,
            0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u, 0xa2bfe8a1u, 0xa81a664bu,
            0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
            0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au,
            0x5b9cca4fu, 0x682e6ff3u, 0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u,
            0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u,
        };
        uint32_t words[64];
        for (int index = 0; index < 16; ++index) {
            words[index] = (static_cast<uint32_t>(block_[index * 4]) << 24)
                | (static_cast<uint32_t>(block_[index * 4 + 1]) << 16)
                | (static_cast<uint32_t>(block_[index * 4 + 2]) << 8)
                | static_cast<uint32_t>(block_[index * 4 + 3]);
        }
        for (int index = 16; index < 64; ++index) {
            const uint32_t s0 = rotateRight(words[index - 15], 7) ^ rotateRight(words[index - 15], 18)
                ^ (words[index - 15] >> 3);
            const uint32_t s1 = rotateRight(words[index - 2], 17) ^ rotateRight(words[index - 2], 19)
                ^ (words[index - 2] >> 10);
            words[index] = words[index - 16] + s0 + words[index - 7] + s1;
        }
        uint32_t a = state_[0], b = state_[1], c = state_[2], d = state_[3];
        uint32_t e = state_[4], f = state_[5], g = state_[6], h = state_[7];
        for (int index = 0; index < 64; ++index) {
            const uint32_t s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
            const uint32_t choice = (e & f) ^ (~e & g);
            const uint32_t temp1 = h + s1 + choice + constants[index] + words[index];
            const uint32_t s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
            const uint32_t majority = (a & b) ^ (a & c) ^ (b & c);
            const uint32_t temp2 = s0 + majority;
            h = g;
            g = f;
            f = e;
            e = d + temp1;
            d = c;
            c = b;
            b = a;
            a = temp1 + temp2;
        }
        state_[0] += a;
        state_[1] += b;
        state_[2] += c;
        state_[3] += d;
        state_[4] += e;
        state_[5] += f;
        state_[6] += g;
        state_[7] += h;
    }
};

// ---------------------------------------------------------------------------
// Files and WAV writing.
// ---------------------------------------------------------------------------

bool readFile(const char* path, std::vector<char>& bytes) {
    std::FILE* file = std::fopen(path, "rb");
    if (file == nullptr) return false;
    std::fseek(file, 0, SEEK_END);
    const long size = std::ftell(file);
    std::fseek(file, 0, SEEK_SET);
    if (size < 0) { std::fclose(file); return false; }
    bytes.resize(static_cast<size_t>(size));
    const size_t read = bytes.empty() ? 0 : std::fread(bytes.data(), 1, bytes.size(), file);
    std::fclose(file);
    return read == bytes.size();
}

bool writeFile(const char* path, const std::vector<uint8_t>& bytes) {
    std::FILE* file = std::fopen(path, "wb");
    if (file == nullptr) return false;
    const size_t written = bytes.empty() ? 0 : std::fwrite(bytes.data(), 1, bytes.size(), file);
    std::fclose(file);
    return written == bytes.size();
}

void appendLe16(std::vector<uint8_t>& bytes, uint16_t value) {
    bytes.push_back(static_cast<uint8_t>(value & 0xFF));
    bytes.push_back(static_cast<uint8_t>((value >> 8) & 0xFF));
}
void appendLe32(std::vector<uint8_t>& bytes, uint32_t value) {
    for (int index = 0; index < 4; ++index) bytes.push_back(static_cast<uint8_t>((value >> (8 * index)) & 0xFF));
}

std::vector<uint8_t> encodePcm16Wav(const std::vector<float>& samples, int channels, int sampleRate) {
    const size_t frames = samples.size() / static_cast<size_t>(channels);
    const uint32_t dataSize = static_cast<uint32_t>(frames * static_cast<size_t>(channels) * 2);
    std::vector<uint8_t> bytes;
    bytes.reserve(44 + dataSize);
    bytes.insert(bytes.end(), {'R', 'I', 'F', 'F'});
    appendLe32(bytes, 36 + dataSize);
    bytes.insert(bytes.end(), {'W', 'A', 'V', 'E'});
    bytes.insert(bytes.end(), {'f', 'm', 't', ' '});
    appendLe32(bytes, 16);
    appendLe16(bytes, 1);
    appendLe16(bytes, static_cast<uint16_t>(channels));
    appendLe32(bytes, static_cast<uint32_t>(sampleRate));
    appendLe32(bytes, static_cast<uint32_t>(sampleRate * channels * 2));
    appendLe16(bytes, static_cast<uint16_t>(channels * 2));
    appendLe16(bytes, 16);
    bytes.insert(bytes.end(), {'d', 'a', 't', 'a'});
    appendLe32(bytes, dataSize);
    for (float sample : samples) {
        float bounded = sample;
        if (!std::isfinite(bounded)) bounded = 0.0f;
        if (bounded < -1.0f) bounded = -1.0f;
        if (bounded > 1.0f) bounded = 1.0f;
        // Same rounding rule as packages/renderer-webaudio/src/wav.ts.
        const double scaled = static_cast<double>(bounded) * (bounded < 0.0f ? 32768.0 : 32767.0);
        const long rounded = static_cast<long>(std::floor(scaled + 0.5));
        const int pcm = static_cast<int>(std::max(-32768L, std::min(32767L, rounded)));
        appendLe16(bytes, static_cast<uint16_t>(static_cast<int16_t>(pcm)));
    }
    return bytes;
}

std::string jsonEscape(const std::string& text) {
    std::string out;
    out.reserve(text.size() + 8);
    for (char c : text) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(c) < 0x20) {
                    char buffer[8];
                    std::snprintf(buffer, sizeof(buffer), "\\u%04x", static_cast<unsigned char>(c));
                    out += buffer;
                } else {
                    out.push_back(c);
                }
                break;
        }
    }
    return out;
}

int failWithLine(const std::string& planPath, const std::string& error) {
    std::printf("{\"engine\":\"native\",\"plan\":\"%s\",\"error\":\"%s\"}\n",
        jsonEscape(planPath).c_str(), jsonEscape(error).c_str());
    return 2;
}

void usage() {
    std::fprintf(stderr,
        "usage: anae-native-run <plan.json> <out.wav> [--swap <plan2.json> --swap-block N]\n");
}

struct RenderJob {
    std::vector<char> bytes;
    long long frames = 0;
    int sampleRate = 0;
    int blockFrames = 0;
    int channels = 0;
};

bool loadJob(const std::string& path, RenderJob& job) {
    if (!readFile(path.c_str(), job.bytes)) return false;
    return true;
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 3) { usage(); return 1; }
    const std::string planPath = argv[1];
    const std::string outPath = argv[2];
    std::string swapPath;
    long long swapBlock = -1;
    for (int index = 3; index < argc; ++index) {
        const std::string arg = argv[index];
        if (arg == "--swap" && index + 1 < argc) {
            swapPath = argv[++index];
        } else if (arg == "--swap-block" && index + 1 < argc) {
            swapBlock = std::atoll(argv[++index]);
        } else {
            usage();
            return 1;
        }
    }
    if (!swapPath.empty() && swapBlock < 0) {
        std::fprintf(stderr, "--swap needs --swap-block N\n");
        return 1;
    }

    RenderJob job;
    if (!loadJob(planPath, job)) {
        std::fprintf(stderr, "cannot read plan: %s\n", planPath.c_str());
        return failWithLine(planPath, "cannot read plan file");
    }
    void* engine = ane_engine_create(job.bytes.data(), job.bytes.size());
    if (engine == nullptr) return failWithLine(planPath, ane_engine_last_error());
    double info[4] = {0.0, 0.0, 0.0, 0.0};
    ane_engine_plan_info(engine, info, 4);
    job.sampleRate = static_cast<int>(info[0]);
    job.blockFrames = static_cast<int>(info[1]);
    job.channels = static_cast<int>(info[2]);
    job.frames = static_cast<long long>(info[3]);

    std::vector<char> swapBytes;
    if (!swapPath.empty()) {
        if (!readFile(swapPath.c_str(), swapBytes)) {
            ane_engine_destroy(engine);
            std::fprintf(stderr, "cannot read swap plan: %s\n", swapPath.c_str());
            return failWithLine(planPath, "cannot read swap plan file");
        }
        const long long totalBlocks = (job.frames + job.blockFrames - 1) / job.blockFrames;
        if (swapBlock <= 0 || swapBlock >= totalBlocks) {
            ane_engine_destroy(engine);
            return failWithLine(planPath, "swap block is outside the render window");
        }
    }

    std::vector<float> output(static_cast<size_t>(job.frames) * static_cast<size_t>(job.channels), 0.0f);
    // The rendered window follows the active plan's duration, which a swap may
    // extend or shorten (M2.5-05b). `targetFrames` is refreshed from
    // ane_engine_plan_info right after a successful swap, matching the ABI's
    // visible point; the playback position itself continues across the swap.
    long long targetFrames = job.frames;
    long long renderedFrames = 0;
    long long blockIndex = 0;
    bool swapPublished = false;
    while (renderedFrames < targetFrames) {
        if (!swapPath.empty() && blockIndex == swapBlock && !swapPublished) {
            const int swapResult = ane_engine_swap(engine, swapBytes.data(), swapBytes.size());
            if (swapResult != 0) {
                const std::string error = ane_engine_last_error();
                ane_engine_destroy(engine);
                return failWithLine(planPath, error);
            }
            swapPublished = true;
            double replacement[4] = {0.0, 0.0, 0.0, 0.0};
            ane_engine_plan_info(engine, replacement, 4);
            targetFrames = static_cast<long long>(replacement[3]);
            const size_t needed = static_cast<size_t>(targetFrames) * static_cast<size_t>(job.channels);
            if (needed > output.size()) output.resize(needed, 0.0f);
        }
        const int count = static_cast<int>(std::min<long long>(job.blockFrames, targetFrames - renderedFrames));
        float* target = output.data() + static_cast<size_t>(renderedFrames) * static_cast<size_t>(job.channels);
        if (ane_engine_render(engine, target, count) != 0) {
            ane_engine_destroy(engine);
            return failWithLine(planPath, "render failed");
        }
        renderedFrames += count;
        ++blockIndex;
    }
    if (!swapPath.empty() && !swapPublished) {
        ane_engine_destroy(engine);
        return failWithLine(planPath, "swap block is outside the render window");
    }
    // A shortened replacement may end behind the current position; the runner
    // then writes only the frames that were actually rendered.
    output.resize(static_cast<size_t>(renderedFrames) * static_cast<size_t>(job.channels));
    job.frames = renderedFrames;

    double stats[6] = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
    ane_engine_stats(engine, stats, 6);
    const unsigned renderAllocations = ane_engine_render_allocations(engine);
    ane_engine_destroy(engine);

    double peak = 0.0;
    double energy = 0.0;
    for (float sample : output) {
        const double value = static_cast<double>(sample);
        const double magnitude = std::fabs(value);
        if (magnitude > peak) peak = magnitude;
        energy += value * value;
    }
    const double rms = output.empty() ? 0.0 : std::sqrt(energy / static_cast<double>(output.size()));

    const std::vector<uint8_t> wav = encodePcm16Wav(output, job.channels, job.sampleRate);
    if (!writeFile(outPath.c_str(), wav)) {
        std::fprintf(stderr, "cannot write wav: %s\n", outPath.c_str());
        return failWithLine(planPath, "cannot write wav file");
    }
    Sha256 sha;
    sha.update(wav.data(), wav.size());

    std::printf("{\"engine\":\"native\",\"plan\":\"%s\",\"blocks\":%lld,\"frames\":%lld,"
        "\"maxBlockUs\":%.3f,\"overBudget\":%lld,\"nodes\":%lld,\"connections\":%lld,"
        "\"sha256\":\"%s\",\"peak\":%.6f,\"rms\":%.6f,\"renderAllocations\":%u}\n",
        jsonEscape(planPath).c_str(), static_cast<long long>(stats[2]), job.frames,
        stats[3], static_cast<long long>(stats[4]),
        static_cast<long long>(stats[0]), static_cast<long long>(stats[1]),
        sha.hexDigest().c_str(), peak, rms, renderAllocations);
    return 0;
}

// ANAE native engine · hard self-check.
//
// Covers the M2.5-05 acceptance checks plus the M2.5-05a repair:
//   1. sine -> gain -> output: 220 Hz +/- 0.1 Hz, peak within 0.002.
//   2. shared LFO modulation into two gains (phase-consistent fan-out).
//   3. sample-accurate timeline / event-source gate frames (+ same-frame order).
//   4. embedded 0.1 s mono sample; two independent sample-player instances,
//      0.1.0 one-shot and 0.2.0 start/stop/loop transport.
//   5. two engines from different plans, interleaved renders, no shared state.
//   6. block-boundary graph swap: first-block effect + maximum sample jump.
//   7. plan-swap state takeover: identical plan byte-identical, gain-only change
//      <= 1 LSB, stateful graph / multi-swap / rejected-swap behaviour.
//   7b. plan-swap duration (M2.5-05b): the published `frames` becomes visible
//      when swap returns and the tail fade / past-the-end silence follow the
//      published plan at the current playback position (lengthen, shorten,
//      shorten behind the position, block crossing the end, consecutive swaps,
//      rejected swaps, identical plan, gain-only, two-instance isolation).
//   7c. delay history across a compatible swap (M2.5-05e): the ring is sized for
//      the module's maximum time, so lengthening, shortening, fractional,
//      ring-boundary, feedback and instance-isolation swaps keep the input
//      history the new tap needs; the same/lengthen/shorten no-feedback window
//      matches a continuous replacement render sample-for-sample and the
//      feedback window matches a piecewise delay-loop model.
//   8. >= 50-node graph performance, 3 runs.
//   9. reverb, modal-resonator, compressor and limiter load and sound.
//  10. invalid parameters and unknown modules fail with an explicit error.
//
// Usage: anae-selfcheck <output-dir>
// Writes <output-dir>/selfcheck/plans/*.json and
//        <output-dir>/selfcheck/results-selfcheck.json.

#include "../include/anae_native.h"

#include "blink_periodic_wave.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>
#include <utility>
#include <vector>

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kFadeSeconds = 0.008;

int g_failures = 0;

void expect(bool condition, const char* label) {
    if (!condition) {
        std::fprintf(stderr, "FAIL %s\n", label);
        ++g_failures;
    }
}

// ---------------------------------------------------------------------------
// JSON output helpers.
// ---------------------------------------------------------------------------

std::string jsonNumber(double value) {
    char buffer[64];
    if (value == std::floor(value) && std::fabs(value) < 1.0e15) {
        std::snprintf(buffer, sizeof(buffer), "%.0f", value);
    } else {
        std::snprintf(buffer, sizeof(buffer), "%.9g", value);
    }
    return buffer;
}

std::string jsonBool(bool value) { return value ? "true" : "false"; }

std::string jsonQuote(const std::string& text) {
    std::string out = "\"";
    for (char c : text) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: out.push_back(c);
        }
    }
    out += "\"";
    return out;
}

std::string jsonObject(std::initializer_list<std::string> fields) {
    std::string out = "{";
    bool first = true;
    for (const std::string& field : fields) {
        if (!first) out += ",";
        first = false;
        out += field;
    }
    out += "}";
    return out;
}

std::string jsonArray(const std::vector<std::string>& items) {
    std::string out = "[";
    for (size_t index = 0; index < items.size(); ++index) {
        if (index != 0) out += ",";
        out += items[index];
    }
    out += "]";
    return out;
}

std::string field(const char* key, const std::string& value) {
    return jsonQuote(key) + ":" + value;
}
std::string numField(const char* key, double value) { return field(key, jsonNumber(value)); }
std::string boolField(const char* key, bool value) { return field(key, jsonBool(value)); }
std::string stringField(const char* key, const std::string& value) { return field(key, jsonQuote(value)); }

// ---------------------------------------------------------------------------
// Base64 (for embedded sample assets).
// ---------------------------------------------------------------------------

std::string base64Encode(const unsigned char* data, size_t length) {
    static const char* alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve((length + 2) / 3 * 4);
    size_t index = 0;
    while (index + 2 < length) {
        const unsigned value = (static_cast<unsigned>(data[index]) << 16)
            | (static_cast<unsigned>(data[index + 1]) << 8) | static_cast<unsigned>(data[index + 2]);
        out.push_back(alphabet[(value >> 18) & 63]);
        out.push_back(alphabet[(value >> 12) & 63]);
        out.push_back(alphabet[(value >> 6) & 63]);
        out.push_back(alphabet[value & 63]);
        index += 3;
    }
    if (index + 1 == length) {
        const unsigned value = static_cast<unsigned>(data[index]) << 16;
        out.push_back(alphabet[(value >> 18) & 63]);
        out.push_back(alphabet[(value >> 12) & 63]);
        out += "==";
    } else if (index + 2 == length) {
        const unsigned value = (static_cast<unsigned>(data[index]) << 16)
            | (static_cast<unsigned>(data[index + 1]) << 8);
        out.push_back(alphabet[(value >> 18) & 63]);
        out.push_back(alphabet[(value >> 12) & 63]);
        out.push_back(alphabet[(value >> 6) & 63]);
        out.push_back('=');
    }
    return out;
}

std::string assetJson(long long handle, int sampleRate, int channels, const std::vector<float>& pcm) {
    const long long frames = static_cast<long long>(pcm.size()) / channels;
    const std::string encoded = base64Encode(
        reinterpret_cast<const unsigned char*>(pcm.data()), pcm.size() * sizeof(float));
    return jsonObject({
        numField("handle", static_cast<double>(handle)),
        stringField("assetId", "sha256-of-bytes"),
        stringField("name", "selfcheck-sine.wav"),
        numField("sampleRate", sampleRate),
        numField("channels", channels),
        numField("frames", static_cast<double>(frames)),
        stringField("pcmBase64", encoded),
    });
}

// ---------------------------------------------------------------------------
// Prepared plan builder.
// ---------------------------------------------------------------------------

struct PlanBuild {
    long long sampleRate = 48000;
    long long blockFrames = 128;
    long long channels = 1;
    long long frames = 24000;
    long long seed = 42;
    std::string graphId = "selfcheck";
    std::vector<std::string> nodes;
    std::vector<std::string> connections;
    std::vector<std::string> timeline;
    std::vector<std::string> assets;
    std::string outputNode;

    std::string addNode(const char* id, const char* moduleId, const char* version,
        std::initializer_list<std::pair<const char*, double>> parameters = {}) {
        std::string paramObject = "{";
        bool firstParameter = true;
        for (const auto& parameter : parameters) {
            if (!firstParameter) paramObject += ",";
            firstParameter = false;
            paramObject += field(parameter.first, jsonNumber(parameter.second));
        }
        paramObject += "}";
        nodes.push_back(jsonObject({
            stringField("id", id),
            stringField("moduleId", moduleId),
            stringField("moduleVersion", version),
            field("parameters", paramObject),
        }));
        return id;
    }

    void addConnection(const std::string& fromNode, const std::string& fromPort,
        const std::string& toNode, const std::string& toPort) {
        const std::string id = "c" + std::to_string(connections.size());
        connections.push_back(jsonObject({
            stringField("id", id),
            field("from", jsonObject({stringField("nodeId", fromNode), stringField("portId", fromPort)})),
            field("to", jsonObject({stringField("nodeId", toNode), stringField("portId", toPort)})),
        }));
    }

    void addTrigger(double timeSeconds, const std::string& nodeId, const std::string& portId) {
        timeline.push_back(jsonObject({
            stringField("id", "t" + std::to_string(timeline.size())),
            stringField("type", "trigger"),
            numField("timeSeconds", timeSeconds),
            field("target", jsonObject({stringField("nodeId", nodeId), stringField("portId", portId)})),
        }));
    }

    std::string toJson() const {
        return jsonObject({
            stringField("schemaVersion", "anae-native-plan/1"),
            field("graph", jsonObject({
                stringField("schemaVersion", "0.2.0"),
                stringField("graphId", graphId),
                numField("revision", 0),
                numField("seed", static_cast<double>(seed)),
                field("layers", "[]"),
                field("nodes", jsonArray(nodes)),
                field("connections", jsonArray(connections)),
                field("timeline", jsonArray(timeline)),
                field("output", jsonObject({stringField("nodeId", outputNode), stringField("portId", "audioOut")})),
            })),
            numField("sampleRate", static_cast<double>(sampleRate)),
            numField("blockFrames", static_cast<double>(blockFrames)),
            numField("channels", static_cast<double>(channels)),
            numField("frames", static_cast<double>(frames)),
            numField("seed", static_cast<double>(seed)),
            field("assets", jsonArray(assets)),
        });
    }
};

// ---------------------------------------------------------------------------
// Render helper.
// ---------------------------------------------------------------------------

struct RenderOutcome {
    bool ok = false;
    std::string error;
    std::vector<float> samples;
    double stats[6] = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
    unsigned allocations = 0;
    int sampleRate = 0;
    int blockFrames = 0;
    int channels = 0;
    long long frames = 0;
    long long blocks = 0;
};

RenderOutcome renderPlan(const std::string& planJson) {
    RenderOutcome outcome;
    void* engine = ane_engine_create(planJson.c_str(), planJson.size());
    if (engine == nullptr) {
        outcome.error = ane_engine_last_error();
        return outcome;
    }
    double info[4] = {0.0, 0.0, 0.0, 0.0};
    ane_engine_plan_info(engine, info, 4);
    outcome.sampleRate = static_cast<int>(info[0]);
    outcome.blockFrames = static_cast<int>(info[1]);
    outcome.channels = static_cast<int>(info[2]);
    outcome.frames = static_cast<long long>(info[3]);
    outcome.samples.assign(static_cast<size_t>(outcome.frames) * static_cast<size_t>(outcome.channels), 0.0f);
    long long remaining = outcome.frames;
    long long offset = 0;
    while (remaining > 0) {
        const int count = static_cast<int>(std::min<long long>(outcome.blockFrames, remaining));
        const int result = ane_engine_render(engine, outcome.samples.data() + offset, count);
        if (result != 0) {
            outcome.error = "render failed";
            ane_engine_destroy(engine);
            return outcome;
        }
        offset += static_cast<long long>(count) * outcome.channels;
        remaining -= count;
        ++outcome.blocks;
    }
    ane_engine_stats(engine, outcome.stats, 6);
    outcome.allocations = ane_engine_render_allocations(engine);
    ane_engine_destroy(engine);
    outcome.ok = true;
    return outcome;
}

// ---------------------------------------------------------------------------
// Signal helpers.
// ---------------------------------------------------------------------------

double fadeGain(long long frame, long long total, int sampleRate) {
    const double fadeFrames = kFadeSeconds * static_cast<double>(sampleRate);
    double gain = 1.0;
    if (frame <= 0) {
        gain = 0.0;
    } else if (static_cast<double>(frame) < fadeFrames) {
        gain = static_cast<double>(frame) / fadeFrames;
    }
    const double remaining = static_cast<double>(total - frame);
    if (remaining < fadeFrames) {
        const double tail = remaining > 0.0 ? remaining / fadeFrames : 0.0;
        if (tail < gain) gain = tail;
    }
    return gain;
}

double sineAt(long long frame, double frequency, int sampleRate) {
    return std::sin(2.0 * kPi * frequency * static_cast<double>(frame) / static_cast<double>(sampleRate));
}

double maxAbs(const std::vector<float>& samples) {
    double peak = 0.0;
    for (float sample : samples) peak = std::max(peak, std::fabs(static_cast<double>(sample)));
    return peak;
}

double maxAbsDifference(const std::vector<float>& left, const std::vector<float>& right) {
    if (left.size() != right.size()) return 1.0e9;
    double maximum = 0.0;
    for (size_t index = 0; index < left.size(); ++index) {
        maximum = std::max(maximum, std::fabs(static_cast<double>(left[index]) - static_cast<double>(right[index])));
    }
    return maximum;
}

double maxSampleStep(const std::vector<float>& samples, size_t begin, size_t end) {
    double maximum = 0.0;
    for (size_t index = begin + 1; index < end && index < samples.size(); ++index) {
        maximum = std::max(maximum, std::fabs(static_cast<double>(samples[index]) - static_cast<double>(samples[index - 1])));
    }
    return maximum;
}

double measureFrequency(const std::vector<float>& samples, size_t begin, size_t end, int sampleRate) {
    std::vector<double> crossings;
    for (size_t index = begin + 1; index < end && index < samples.size(); ++index) {
        const double previous = samples[index - 1];
        const double current = samples[index];
        if (previous <= 0.0 && current > 0.0) {
            const double fraction = previous == current ? 0.0 : (-previous) / (current - previous);
            crossings.push_back(static_cast<double>(index - 1) + fraction);
        }
    }
    if (crossings.size() < 3) return 0.0;
    return static_cast<double>(crossings.size() - 1) * static_cast<double>(sampleRate)
        / (crossings.back() - crossings.front());
}

// ---------------------------------------------------------------------------
// Check 1: minimal sine -> gain -> output.
// ---------------------------------------------------------------------------

std::string checkMinimal(const std::string& planDir) {
    PlanBuild plan;
    plan.frames = 24000;
    plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 220.0}});
    plan.addNode("gain", "anae.gain", "0.1.0", {{"gain", 0.5}});
    plan.addConnection("osc", "audioOut", "gain", "audioIn");
    plan.outputNode = "gain";
    const std::string json = plan.toJson();
    std::ofstream(planDir + "/minimal.json", std::ios::binary) << json;

    const RenderOutcome outcome = renderPlan(json);
    expect(outcome.ok, "minimal plan renders");
    if (!outcome.ok) return jsonObject({boolField("passed", false), stringField("error", outcome.error)});

    double maxError = 0.0;
    for (long long frame = 0; frame < outcome.frames; ++frame) {
        const double expected = fadeGain(frame, outcome.frames, outcome.sampleRate)
            * 0.5 * sineAt(frame, 220.0, outcome.sampleRate);
        maxError = std::max(maxError, std::fabs(static_cast<double>(outcome.samples[static_cast<size_t>(frame)]) - expected));
    }
    const size_t begin = static_cast<size_t>(0.02 * outcome.sampleRate);
    const size_t end = outcome.samples.size() - static_cast<size_t>(0.02 * outcome.sampleRate);
    const double frequency = measureFrequency(outcome.samples, begin, end, outcome.sampleRate);
    double peak = 0.0;
    for (size_t index = begin; index < end; ++index) peak = std::max(peak, std::fabs(static_cast<double>(outcome.samples[index])));
    const bool frequencyOk = std::fabs(frequency - 220.0) <= 0.1;
    const bool peakOk = std::fabs(peak - 0.5) <= 0.002;
    const bool fadeOk = std::fabs(static_cast<double>(outcome.samples[0])) < 1.0e-7
        && std::fabs(static_cast<double>(outcome.samples[outcome.samples.size() - 1]))
            < 0.5 * 2.0 / (kFadeSeconds * outcome.sampleRate);
    const bool basicOk = maxError < 2.0e-6 && frequencyOk && peakOk && fadeOk && outcome.allocations == 0;
    expect(basicOk, "minimal sine/gain/frequency/peak/fade");
    return jsonObject({
        boolField("passed", basicOk),
        numField("frequencyHz", frequency),
        numField("frequencyErrorHz", std::fabs(frequency - 220.0)),
        numField("peak", peak),
        numField("peakError", std::fabs(peak - 0.5)),
        numField("maxAbsErrorVsAnalytic", maxError),
        numField("blocks", static_cast<double>(outcome.blocks)),
        numField("renderAllocations", outcome.allocations),
        numField("firstSample", outcome.samples.empty() ? 0.0 : outcome.samples[0]),
        numField("lastSample", outcome.samples.empty() ? 0.0 : outcome.samples.back()),
        numField("sampleRate", outcome.sampleRate),
        numField("frames", static_cast<double>(outcome.frames)),
    });
}

// ---------------------------------------------------------------------------
// Check 2: one LFO fan-out into two gain modulation inputs.
// ---------------------------------------------------------------------------

std::string checkSharedModulation(const std::string& planDir) {
    PlanBuild plan;
    plan.frames = 24000;
    plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 225.0}});
    plan.addNode("lfo", "anae.lfo", "0.1.0", {{"rate", 5.0}, {"depth", 1.0}});
    plan.addNode("g1", "anae.gain", "0.1.0", {{"gain", 0.5}});
    plan.addNode("g2", "anae.gain", "0.1.0", {{"gain", 0.8}});
    plan.addNode("mix", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    plan.addConnection("osc", "audioOut", "g1", "audioIn");
    plan.addConnection("osc", "audioOut", "g2", "audioIn");
    plan.addConnection("lfo", "controlOut", "g1", "modulationIn");
    plan.addConnection("lfo", "controlOut", "g2", "modulationIn");
    plan.addConnection("g1", "audioOut", "mix", "in1");
    plan.addConnection("g2", "audioOut", "mix", "in2");
    plan.outputNode = "mix";
    const std::string json = plan.toJson();
    std::ofstream(planDir + "/shared-modulation.json", std::ios::binary) << json;

    const RenderOutcome outcome = renderPlan(json);
    expect(outcome.ok, "shared modulation plan renders");
    if (!outcome.ok) return jsonObject({boolField("passed", false), stringField("error", outcome.error)});

    double maxError = 0.0;
    for (long long frame = 0; frame < outcome.frames; ++frame) {
        const double carrier = sineAt(frame, 225.0, outcome.sampleRate);
        const double lfo = std::sin(2.0 * kPi * 5.0 * static_cast<double>(frame) / static_cast<double>(outcome.sampleRate));
        const double factor = 0.5 + 0.5 * lfo;
        const double expected = fadeGain(frame, outcome.frames, outcome.sampleRate) * (0.5 + 0.8) * carrier * factor;
        maxError = std::max(maxError, std::fabs(static_cast<double>(outcome.samples[static_cast<size_t>(frame)]) - expected));
    }
    // At frame 2400 (t=0.05 s) both gains are at the modulation maximum:
    // output = (0.5 + 0.8) * sin(2*pi*11.25) = 1.3.
    const double atMaximum = outcome.samples[2400];
    // At frame 7200 (t=0.15 s) the LFO is at its minimum, factor = 0, and the
    // carrier is -1: an unmodulated gain would still be audible here.
    const double atMinimum = outcome.samples[7200];
    const bool ok = maxError < 3.0e-6 && std::fabs(atMaximum - 1.3) < 3.0e-6 && std::fabs(atMinimum) < 3.0e-6;
    expect(ok, "shared modulation fan-out and phase");
    return jsonObject({
        boolField("passed", ok),
        numField("maxAbsErrorVsAnalytic", maxError),
        numField("valueAtModulationMaximum", atMaximum),
        numField("valueAtModulationMinimum", atMinimum),
        numField("renderAllocations", outcome.allocations),
        stringField("check", "lfo -> two gain modulationIn, same phase"),
    });
}

// ---------------------------------------------------------------------------
// Check 3: gate events are sample-accurate; same-frame order is decided last.
// ---------------------------------------------------------------------------

std::string checkEvents(const std::string& planDir) {
    const int rate = 48000;
    const double frequency = 220.0;

    // 3a. Timeline triggers: gate open/close driven by graph.timeline.
    PlanBuild timed;
    timed.frames = 24000;
    timed.addNode("osc", "anae.sine", "0.1.0", {{"frequency", frequency}});
    timed.addNode("gain", "anae.gain", "0.1.0", {{"gain", 0.5}});
    timed.addNode("gate", "anae.gate", "0.1.0");
    timed.addConnection("osc", "audioOut", "gain", "audioIn");
    timed.addConnection("gain", "audioOut", "gate", "audioIn");
    timed.addTrigger(0.122, "gate", "open");
    timed.addTrigger(0.172, "gate", "close");
    timed.outputNode = "gate";
    const std::string timedJson = timed.toJson();
    std::ofstream(planDir + "/events.json", std::ios::binary) << timedJson;
    const RenderOutcome timedOutcome = renderPlan(timedJson);
    expect(timedOutcome.ok, "timeline event plan renders");

    const long long openFrame = static_cast<long long>(std::ceil(0.122 * rate));
    const long long closeFrame = static_cast<long long>(std::ceil(0.172 * rate));
    double timedError = 1.0e9;
    if (timedOutcome.ok) {
        timedError = 0.0;
        for (long long frame = 0; frame < timedOutcome.frames; ++frame) {
            double expected = 0.0;
            if (frame >= openFrame && frame < closeFrame) {
                expected = fadeGain(frame, timedOutcome.frames, rate) * 0.5 * sineAt(frame, frequency, rate);
            }
            timedError = std::max(timedError, std::fabs(
                static_cast<double>(timedOutcome.samples[static_cast<size_t>(frame)]) - expected));
        }
    }
    const bool timelineOk = timedOutcome.ok && timedError < 2.0e-6
        && std::fabs(static_cast<double>(timedOutcome.samples[static_cast<size_t>(openFrame - 1)])) < 1.0e-7
        && std::fabs(static_cast<double>(timedOutcome.samples[static_cast<size_t>(openFrame)])) > 0.05
        && std::fabs(static_cast<double>(timedOutcome.samples[static_cast<size_t>(closeFrame - 1)])) > 0.05
        && std::fabs(static_cast<double>(timedOutcome.samples[static_cast<size_t>(closeFrame)])) < 1.0e-7;
    expect(timelineOk, "timeline gate open/close frames are sample-accurate");

    // 3b. Two events at the same instant: the later project-order event wins.
    PlanBuild same;
    same.frames = 24000;
    same.addNode("osc", "anae.sine", "0.1.0", {{"frequency", frequency}});
    same.addNode("gain", "anae.gain", "0.1.0", {{"gain", 0.5}});
    same.addNode("gate", "anae.gate", "0.1.0");
    same.addNode("open-a", "anae.event-source", "0.1.0", {{"atSeconds", 0.11}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    same.addNode("open-b", "anae.event-source", "0.1.0", {{"atSeconds", 0.14}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    same.addNode("close-b", "anae.event-source", "0.1.0", {{"atSeconds", 0.14}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    same.addConnection("osc", "audioOut", "gain", "audioIn");
    same.addConnection("gain", "audioOut", "gate", "audioIn");
    same.addConnection("open-a", "eventOut", "gate", "open");
    same.addConnection("open-b", "eventOut", "gate", "open");
    same.addConnection("close-b", "eventOut", "gate", "close");
    same.outputNode = "gate";
    const std::string sameJson = same.toJson();
    std::ofstream(planDir + "/events-same-frame.json", std::ios::binary) << sameJson;
    const RenderOutcome sameOutcome = renderPlan(sameJson);
    expect(sameOutcome.ok, "same-frame event plan renders");
    const long long sameFrame = static_cast<long long>(std::ceil(0.14 * rate));
    const long long firstOpenFrame = static_cast<long long>(std::ceil(0.11 * rate));
    bool sameOk = sameOutcome.ok;
    double sameError = 1.0e9;
    double maxAfterSameInstant = 1.0e9;
    if (sameOutcome.ok) {
        sameError = 0.0;
        for (long long frame = 0; frame < sameOutcome.frames; ++frame) {
            double expected = 0.0;
            if (frame >= firstOpenFrame && frame < sameFrame) {
                expected = fadeGain(frame, sameOutcome.frames, rate) * 0.5 * sineAt(frame, frequency, rate);
            }
            sameError = std::max(sameError, std::fabs(
                static_cast<double>(sameOutcome.samples[static_cast<size_t>(frame)]) - expected));
        }
        maxAfterSameInstant = 0.0;
        for (long long frame = sameFrame; frame < sameOutcome.frames; ++frame) {
            maxAfterSameInstant = std::max(maxAfterSameInstant, std::fabs(
                static_cast<double>(sameOutcome.samples[static_cast<size_t>(frame)])));
        }
        sameOk = sameError < 2.0e-6 && maxAfterSameInstant < 1.0e-7
            && std::fabs(static_cast<double>(sameOutcome.samples[static_cast<size_t>(sameFrame - 1)])) > 0.05;
    }
    expect(sameOk, "same-frame events: the later event decides");

    const bool ok = timelineOk && sameOk;
    return jsonObject({
        boolField("passed", ok),
        stringField("timelineTriggered", jsonObject({
            boolField("passed", timelineOk),
            numField("maxAbsErrorVsAnalytic", timedError),
            numField("openFrame", static_cast<double>(openFrame)),
            numField("closeFrame", static_cast<double>(closeFrame)),
            numField("valueBeforeOpenFrame", timedOutcome.samples.empty() ? -1.0 : timedOutcome.samples[static_cast<size_t>(openFrame - 1)]),
            numField("valueAtOpenFrame", timedOutcome.samples.empty() ? -1.0 : timedOutcome.samples[static_cast<size_t>(openFrame)]),
            numField("valueAtCloseFrame", timedOutcome.samples.empty() ? -1.0 : timedOutcome.samples[static_cast<size_t>(closeFrame)]),
        })),
        stringField("sameInstantOrder", jsonObject({
            boolField("passed", sameOk),
            numField("maxAbsErrorVsAnalytic", sameError),
            numField("sameInstantFrame", static_cast<double>(sameFrame)),
            numField("maxAbsAfterSameInstant", maxAfterSameInstant),
            boolField("laterEventWon", sameOk),
        })),
    });
}
// ---------------------------------------------------------------------------
// Check 4: embedded sample assets, two independent sample players.
// ---------------------------------------------------------------------------

std::string checkSamples(const std::string& planDir) {
    std::vector<float> ramp(4800);
    for (size_t index = 0; index < ramp.size(); ++index) ramp[index] = static_cast<float>(0.5 * static_cast<double>(index) / 4800.0);
    std::vector<float> flat(2400, -0.25f);

    // 0.2.0 transport: player 1 one-shot starts at 0.02 s, player 2 loops from 0.05 s.
    PlanBuild transport;
    transport.frames = 24000;
    transport.assets.push_back(assetJson(1, 48000, 1, ramp));
    transport.assets.push_back(assetJson(2, 48000, 1, flat));
    transport.addNode("p1", "anae.sample-player", "0.2.0", {{"sampleId", 1.0}, {"loop", 0.0}});
    transport.addNode("p2", "anae.sample-player", "0.2.0", {{"sampleId", 2.0}, {"loop", 1.0}});
    transport.addNode("s1start", "anae.event-source", "0.1.0", {{"atSeconds", 0.02}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    transport.addNode("s1stop", "anae.event-source", "0.1.0", {{"atSeconds", 0.2}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    transport.addNode("s2start", "anae.event-source", "0.1.0", {{"atSeconds", 0.05}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    transport.addNode("s2stop", "anae.event-source", "0.1.0", {{"atSeconds", 0.3}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    transport.addNode("mix", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    transport.addConnection("p1", "audioOut", "mix", "in1");
    transport.addConnection("p2", "audioOut", "mix", "in2");
    transport.addConnection("s1start", "eventOut", "p1", "start");
    transport.addConnection("s1stop", "eventOut", "p1", "stop");
    transport.addConnection("s2start", "eventOut", "p2", "start");
    transport.addConnection("s2stop", "eventOut", "p2", "stop");
    transport.outputNode = "mix";
    const std::string transportJson = transport.toJson();
    std::ofstream(planDir + "/sample-two-instances.json", std::ios::binary) << transportJson;
    const RenderOutcome transportOutcome = renderPlan(transportJson);
    expect(transportOutcome.ok, "sample transport plan renders");
    double transportError = 1.0e9;
    if (transportOutcome.ok) {
        transportError = 0.0;
        const int rate = transportOutcome.sampleRate;
        for (long long frame = 0; frame < transportOutcome.frames; ++frame) {
            double p1 = 0.0;
            double p2 = 0.0;
            if (frame >= 960 && frame < 5760) p1 = static_cast<double>(ramp[static_cast<size_t>(frame - 960)]);
            if (frame >= 2400 && frame < 14400) p2 = -0.25;
            const double expected = fadeGain(frame, transportOutcome.frames, rate) * (p1 + p2);
            transportError = std::max(transportError, std::fabs(
                static_cast<double>(transportOutcome.samples[static_cast<size_t>(frame)]) - expected));
        }
    }
    const bool transportOk = transportOutcome.ok && transportError < 1.0e-6
        && std::fabs(static_cast<double>(transportOutcome.samples[959])) < 1.0e-7
        && std::fabs(static_cast<double>(transportOutcome.samples[2400])
            - (0.5 * 1440.0 / 4800.0 - 0.25)) < 1.0e-6
        && std::fabs(static_cast<double>(transportOutcome.samples[5759])
            - (0.5 * 4799.0 / 4800.0 - 0.25)) < 1.0e-6
        && std::fabs(static_cast<double>(transportOutcome.samples[5760]) - (-0.25)) < 1.0e-6
        && std::fabs(static_cast<double>(transportOutcome.samples[14399]) - (-0.25)) < 1.0e-6
        && std::fabs(static_cast<double>(transportOutcome.samples[14400])) < 1.0e-7;
    expect(transportOk, "sample-player 0.2.0 transport / loop / independent instances");

    // 0.1.0 one-shot: both instances start with the render window.
    PlanBuild oneShot;
    oneShot.frames = 12000;
    oneShot.assets.push_back(assetJson(1, 48000, 1, ramp));
    oneShot.assets.push_back(assetJson(2, 48000, 1, flat));
    oneShot.addNode("p1", "anae.sample-player", "0.1.0", {{"sampleId", 1.0}});
    oneShot.addNode("p2", "anae.sample-player", "0.1.0", {{"sampleId", 2.0}});
    oneShot.addNode("mix", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    oneShot.addConnection("p1", "audioOut", "mix", "in1");
    oneShot.addConnection("p2", "audioOut", "mix", "in2");
    oneShot.outputNode = "mix";
    const std::string oneShotJson = oneShot.toJson();
    std::ofstream(planDir + "/sample-one-shot.json", std::ios::binary) << oneShotJson;
    const RenderOutcome oneShotOutcome = renderPlan(oneShotJson);
    expect(oneShotOutcome.ok, "sample 0.1.0 plan renders");
    double oneShotError = 1.0e9;
    if (oneShotOutcome.ok) {
        oneShotError = 0.0;
        for (long long frame = 0; frame < oneShotOutcome.frames; ++frame) {
            double expected = 0.0;
            if (frame < 4800) expected += static_cast<double>(ramp[static_cast<size_t>(frame)]);
            if (frame < 2400) expected += -0.25;
            expected *= fadeGain(frame, oneShotOutcome.frames, oneShotOutcome.sampleRate);
            oneShotError = std::max(oneShotError, std::fabs(
                static_cast<double>(oneShotOutcome.samples[static_cast<size_t>(frame)]) - expected));
        }
    }
    const bool oneShotOk = oneShotOutcome.ok && oneShotError < 1.0e-6;
    expect(oneShotOk, "sample-player 0.1.0 one-shot");

    return jsonObject({
        boolField("passed", transportOk && oneShotOk),
        stringField("transport", jsonObject({
            boolField("passed", transportOk),
            numField("maxAbsErrorVsAnalytic", transportError),
            numField("valueBeforeStart", transportOutcome.samples.empty() ? -1.0 : transportOutcome.samples[959]),
            numField("valueAtSecondPlayerStart", transportOutcome.samples.empty() ? -1.0 : transportOutcome.samples[2400]),
            numField("valueBeforeNaturalEnd", transportOutcome.samples.empty() ? -1.0 : transportOutcome.samples[5759]),
            numField("valueAfterNaturalEnd", transportOutcome.samples.empty() ? -1.0 : transportOutcome.samples[5760]),
            numField("valueAfterLoopStop", transportOutcome.samples.empty() ? -1.0 : transportOutcome.samples[14400]),
            numField("player1StartFrame", 960),
            numField("player2StartFrame", 2400),
        })),
        stringField("oneShot", jsonObject({
            boolField("passed", oneShotOk),
            numField("maxAbsErrorVsAnalytic", oneShotError),
        })),
    });
}

// ---------------------------------------------------------------------------
// Check 5: two engines, different parameters, interleaved render.
// ---------------------------------------------------------------------------

std::string checkTwoInstances(const std::string& planDir) {
    auto buildPlan = [](double frequency, double level) {
        PlanBuild plan;
        plan.frames = 12000;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", frequency}});
        plan.addNode("gain", "anae.gain", "0.1.0", {{"gain", level}});
        plan.addConnection("osc", "audioOut", "gain", "audioIn");
        plan.outputNode = "gain";
        return plan.toJson();
    };
    const std::string planA = buildPlan(225.0, 0.4);
    const std::string planB = buildPlan(330.0, 0.6);
    std::ofstream(planDir + "/two-instances-a.json", std::ios::binary) << planA;
    std::ofstream(planDir + "/two-instances-b.json", std::ios::binary) << planB;

    const RenderOutcome referenceA = renderPlan(planA);
    const RenderOutcome referenceB = renderPlan(planB);
    expect(referenceA.ok && referenceB.ok, "two-instance references render");

    struct LiveEngine {
        void* handle = nullptr;
        int blockFrames = 0;
        int channels = 1;
        long long frames = 0;
        long long rendered = 0;
        std::vector<float> samples;
    };
    auto openEngine = [](const std::string& json, LiveEngine& engine) {
        engine.handle = ane_engine_create(json.c_str(), json.size());
        if (engine.handle == nullptr) return false;
        double info[4] = {0.0, 0.0, 0.0, 0.0};
        ane_engine_plan_info(engine.handle, info, 4);
        engine.blockFrames = static_cast<int>(info[1]);
        engine.channels = static_cast<int>(info[2]);
        engine.frames = static_cast<long long>(info[3]);
        engine.samples.assign(static_cast<size_t>(engine.frames) * static_cast<size_t>(engine.channels), 0.0f);
        return true;
    };
    LiveEngine liveA, liveB;
    const bool opened = openEngine(planA, liveA) && openEngine(planB, liveB);
    expect(opened, "two live engines open");
    if (opened) {
        while (liveA.rendered < liveA.frames || liveB.rendered < liveB.frames) {
            auto step = [](LiveEngine& engine) {
                if (engine.rendered >= engine.frames) return;
                const long long remaining = engine.frames - engine.rendered;
                const int count = static_cast<int>(std::min<long long>(engine.blockFrames, remaining));
                float* target = engine.samples.data() + static_cast<size_t>(engine.rendered) * static_cast<size_t>(engine.channels);
                if (ane_engine_render(engine.handle, target, count) != 0) engine.frames = engine.rendered;
                engine.rendered += count;
            };
            step(liveA);
            step(liveB);
        }
        ane_engine_destroy(liveA.handle);
        ane_engine_destroy(liveB.handle);
    }
    const double diffAA = opened ? maxAbsDifference(liveA.samples, referenceA.samples) : 1.0e9;
    const double diffBB = opened ? maxAbsDifference(liveB.samples, referenceB.samples) : 1.0e9;
    const double diffAB = opened ? maxAbsDifference(liveA.samples, liveB.samples) : 0.0;
    const bool ok = referenceA.ok && referenceB.ok && opened && diffAA == 0.0 && diffBB == 0.0 && diffAB > 0.05;
    expect(ok, "two engines are isolated and deterministic");
    return jsonObject({
        boolField("passed", ok),
        numField("interleavedVsSingleA", diffAA),
        numField("interleavedVsSingleB", diffBB),
        numField("differenceBetweenPlans", diffAB),
        numField("engineAFrames", static_cast<double>(referenceA.frames)),
        numField("engineBFrames", static_cast<double>(referenceB.frames)),
        numField("renderAllocationsA", referenceA.allocations),
        numField("renderAllocationsB", referenceB.allocations),
    });
}

// ---------------------------------------------------------------------------
// Check 6: block-boundary swap.
// ---------------------------------------------------------------------------

std::string checkSwap(const std::string& planDir) {
    auto buildPlan = [](double level) {
        PlanBuild plan;
        plan.frames = 24000;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 375.0}});
        plan.addNode("gain", "anae.gain", "0.1.0", {{"gain", level}});
        plan.addConnection("osc", "audioOut", "gain", "audioIn");
        plan.outputNode = "gain";
        return plan.toJson();
    };
    const std::string planA = buildPlan(0.5);
    const std::string planB = buildPlan(0.25);
    std::ofstream(planDir + "/swap-a.json", std::ios::binary) << planA;
    std::ofstream(planDir + "/swap-b.json", std::ios::binary) << planB;

    const RenderOutcome reference = renderPlan(planA);
    expect(reference.ok, "swap reference renders");
    if (!reference.ok) return jsonObject({boolField("passed", false), stringField("error", reference.error)});

    const long long swapBlock = 4;
    const long long swapFrame = swapBlock * 128;

    auto renderWithSwap = [&](const std::string& first, const std::string& second) {
        RenderOutcome outcome;
        void* engine = ane_engine_create(first.c_str(), first.size());
        if (engine == nullptr) { outcome.error = ane_engine_last_error(); return outcome; }
        double info[4] = {0.0, 0.0, 0.0, 0.0};
        ane_engine_plan_info(engine, info, 4);
        outcome.sampleRate = static_cast<int>(info[0]);
        outcome.blockFrames = static_cast<int>(info[1]);
        outcome.channels = static_cast<int>(info[2]);
        outcome.frames = static_cast<long long>(info[3]);
        outcome.samples.assign(static_cast<size_t>(outcome.frames) * static_cast<size_t>(outcome.channels), 0.0f);
        long long rendered = 0;
        long long blockIndex = 0;
        while (rendered < outcome.frames) {
            if (blockIndex == swapBlock) {
                if (ane_engine_swap(engine, second.c_str(), second.size()) != 0) {
                    outcome.error = ane_engine_last_error();
                    ane_engine_destroy(engine);
                    return outcome;
                }
            }
            const long long remaining = outcome.frames - rendered;
            const int count = static_cast<int>(std::min<long long>(outcome.blockFrames, remaining));
            float* target = outcome.samples.data() + static_cast<size_t>(rendered) * static_cast<size_t>(outcome.channels);
            if (ane_engine_render(engine, target, count) != 0) {
                outcome.error = "render failed";
                ane_engine_destroy(engine);
                return outcome;
            }
            rendered += count;
            ++blockIndex;
            ++outcome.blocks;
        }
        ane_engine_stats(engine, outcome.stats, 6);
        outcome.allocations = ane_engine_render_allocations(engine);
        ane_engine_destroy(engine);
        outcome.ok = true;
        return outcome;
    };

    // 6a. Identical swap must not introduce any glitch: the new plan starts at
    // a whole number of 375 Hz cycles (512 frames = 4 cycles), so the output
    // has to be bit-identical to a continuous render.
    const RenderOutcome identical = renderWithSwap(planA, planA);
    expect(identical.ok, "identical-plan swap renders");
    const double identicalDiff = identical.ok ? maxAbsDifference(identical.samples, reference.samples) : 1.0e9;
    const double steadyStep = maxSampleStep(reference.samples, static_cast<size_t>(swapFrame), reference.samples.size());
    const double boundaryStep = identical.ok
        ? std::fabs(static_cast<double>(identical.samples[static_cast<size_t>(swapFrame)])
            - static_cast<double>(identical.samples[static_cast<size_t>(swapFrame - 1)]))
        : 1.0e9;
    const bool identicalOk = identical.ok && identicalDiff == 0.0 && boundaryStep <= steadyStep + 1.0e-7;

    // 6b. Swapped parameters take effect on the first block after the boundary.
    const RenderOutcome changed = renderWithSwap(planA, planB);
    expect(changed.ok, "parameter-swap renders");
    double changedError = 1.0e9;
    if (changed.ok) {
        changedError = 0.0;
        for (long long frame = 0; frame < changed.frames; ++frame) {
            const double localFrame = frame - swapFrame;
            const double level = frame < swapFrame ? 0.5 : 0.25;
            const double expected = fadeGain(frame, changed.frames, changed.sampleRate) * level
                * sineAt(localFrame, 375.0, changed.sampleRate);
            changedError = std::max(changedError, std::fabs(
                static_cast<double>(changed.samples[static_cast<size_t>(frame)]) - expected));
        }
    }
    const double changedBoundaryStep = changed.ok
        ? std::fabs(static_cast<double>(changed.samples[static_cast<size_t>(swapFrame)])
            - static_cast<double>(changed.samples[static_cast<size_t>(swapFrame - 1)]))
        : 1.0e9;
    const bool changedOk = changed.ok && changedError < 2.0e-6
        && std::fabs(static_cast<double>(changed.samples[static_cast<size_t>(swapFrame)])) < 1.0e-7;
    const bool statsOk = identical.ok && changed.ok && identical.stats[5] == 1.0 && changed.stats[5] == 1.0;
    const bool ok = identicalOk && changedOk && statsOk;
    expect(ok, "block-boundary swap");
    return jsonObject({
        boolField("passed", ok),
        numField("swapBlock", static_cast<double>(swapBlock)),
        numField("swapFrame", static_cast<double>(swapFrame)),
        stringField("identicalSwap", jsonObject({
            boolField("passed", identicalOk),
            numField("maxAbsErrorVsContinuousRender", identicalDiff),
            numField("boundarySampleStep", boundaryStep),
            numField("maxSteadySampleStep", steadyStep),
            numField("renderAllocations", identical.ok ? identical.allocations : -1.0),
            numField("swapsPublished", identical.ok ? identical.stats[5] : -1.0),
        })),
        stringField("parameterSwap", jsonObject({
            boolField("passed", changedOk),
            numField("maxAbsErrorVsPiecewiseAnalytic", changedError),
            numField("boundarySampleStep", changedBoundaryStep),
            numField("firstBlockMatchesNewPlan", changed.ok && std::fabs(static_cast<double>(changed.samples[static_cast<size_t>(swapFrame)])) < 1.0e-7 ? 1.0 : 0.0),
            numField("swapsPublished", changed.ok ? changed.stats[5] : -1.0),
        })),
    });
}

// ---------------------------------------------------------------------------
// Check 6b: the four M2.5-05a modules (reverb, modal-resonator, compressor,
// limiter): loadable, audible, finite, no render allocation, tails present.
// The sample-accurate comparison against Web Audio stays with the host side
// (work/m2-5-native-engine/compare-wav.py); this check only proves the engines
// render real sound and fail loudly on invalid parameters.
// ---------------------------------------------------------------------------

std::string checkNewModules(const std::string& planDir) {
    struct Case {
        const char* name;
        const char* moduleId;
        std::initializer_list<std::pair<const char*, double>> parameters;
        const char* sourceModule;
        std::initializer_list<std::pair<const char*, double>> sourceParameters;
        double minimumPeak;
        double maximumPeak;
        double minimumRms;
    };
    static const Case cases[] = {
        {"reverb", "anae.reverb", {{"tailSeconds", 0.6}, {"wet", 0.5}},
            "anae.sine", {{"frequency", 220.0}}, 0.02, 5.0, 0.01},
        {"modal-resonator", "anae.modal-resonator", {{"frequency", 440.0}, {"decay", 0.4}, {"gain", 0.9}},
            "anae.sine", {{"frequency", 440.0}}, 0.02, 100.0, 0.01},
        {"compressor", "anae.compressor", {{"threshold", -30.0}, {"ratio", 4.0}},
            "anae.sine", {{"frequency", 220.0}}, 0.02, 5.0, 0.01},
        {"limiter", "anae.limiter", {{"ceiling", -6.0}},
            "anae.sine", {{"frequency", 220.0}}, 0.02, 0.502, 0.01},
    };
    std::vector<std::string> results;
    bool ok = true;
    double limiterPeak = 0.0;
    for (const Case& item : cases) {
        PlanBuild plan;
        plan.frames = 24000;
        plan.addNode("source", item.sourceModule, "0.1.0", item.sourceParameters);
        plan.addNode("effect", item.moduleId, "0.1.0", item.parameters);
        plan.addConnection("source", "audioOut", "effect", "audioIn");
        plan.outputNode = "effect";
        const std::string json = plan.toJson();
        std::ofstream(planDir + "/new-module-" + item.name + ".json", std::ios::binary) << json;
        const RenderOutcome outcome = renderPlan(json);
        expect(outcome.ok, "new module plan renders");
        double peak = 0.0;
        double rms = 0.0;
        bool finite = outcome.ok;
        if (outcome.ok) {
            size_t count = 0;
            for (float sample : outcome.samples) {
                const double value = static_cast<double>(sample);
                if (!std::isfinite(value)) finite = false;
                peak = std::max(peak, std::fabs(value));
                rms += value * value;
                ++count;
            }
            rms = count > 0 ? std::sqrt(rms / static_cast<double>(count)) : 0.0;
            if (std::string(item.name) == "limiter") limiterPeak = peak;
        }
        const bool caseOk = outcome.ok && finite
            && peak >= item.minimumPeak && peak <= item.maximumPeak
            && rms >= item.minimumRms && outcome.allocations == 0;
        ok = ok && caseOk;
        results.push_back(jsonObject({
            stringField("name", item.name),
            stringField("moduleId", item.moduleId),
            boolField("passed", caseOk),
            numField("peak", peak),
            numField("rms", rms),
            boolField("allFinite", finite),
            numField("renderAllocations", outcome.allocations),
            numField("blocks", static_cast<double>(outcome.blocks)),
        }));
    }
    expect(ok, "every new module loads, sounds and stays finite");

    // Tail behaviour: a 30 ms noise burst through the reverb must still ring
    // after the burst has ended (reverb tail / modal decay), and the limiter
    // must not pass a sample above its linear ceiling.
    struct TailCase { const char* name; const char* moduleId;
        std::initializer_list<std::pair<const char*, double>> parameters; };
    static const TailCase tails[] = {
        {"reverb", "anae.reverb", {{"tailSeconds", 0.6}, {"wet", 0.8}}},
        {"modal-resonator", "anae.modal-resonator", {{"frequency", 440.0}, {"decay", 0.4}, {"gain", 1.0}}},
    };
    std::vector<std::string> tailResults;
    bool tailsOk = true;
    for (const TailCase& item : tails) {
        PlanBuild plan;
        plan.frames = 24000;
        plan.addNode("burst", "anae.noise-burst", "0.1.0", {{"duration", 0.03}});
        plan.addNode("effect", item.moduleId, "0.1.0", item.parameters);
        plan.addConnection("burst", "audioOut", "effect", "audioIn");
        plan.outputNode = "effect";
        const std::string json = plan.toJson();
        std::ofstream(planDir + "/new-module-tail-" + item.name + ".json", std::ios::binary) << json;
        const RenderOutcome outcome = renderPlan(json);
        const size_t windowStart = static_cast<size_t>(0.1 * 48000);
        double windowRms = 0.0;
        size_t windowCount = 0;
        if (outcome.ok) {
            for (size_t index = windowStart; index + 1 < outcome.samples.size(); ++index) {
                const double value = outcome.samples[index];
                windowRms += value * value;
                ++windowCount;
            }
            windowRms = windowCount > 0 ? std::sqrt(windowRms / static_cast<double>(windowCount)) : 0.0;
        }
        const bool caseOk = outcome.ok && windowRms > 1.0e-4 && outcome.allocations == 0;
        tailsOk = tailsOk && caseOk;
        tailResults.push_back(jsonObject({
            stringField("name", item.name),
            boolField("passed", caseOk),
            numField("tailRmsAt100ms", windowRms),
            numField("renderAllocations", outcome.allocations),
        }));
    }
    expect(tailsOk, "reverb and modal-resonator carry a tail past the excitation");

    // The limiter ceiling is a hard sample bound: -6 dBFS is 10^(-6/20).
    const bool ceilingOk = limiterPeak <= std::pow(10.0, -6.0 / 20.0) + 1.0e-6;
    expect(ceilingOk, "the limiter never passes its ceiling");
    ok = ok && tailsOk && ceilingOk;
    return jsonObject({
        boolField("passed", ok),
        field("modules", jsonArray(results)),
        field("tails", jsonArray(tailResults)),
        numField("limiterPeak", limiterPeak),
        numField("limiterCeilingLinear", std::pow(10.0, -6.0 / 20.0)),
        boolField("limiterCeilingRespected", ceilingOk),
    });
}

// ---------------------------------------------------------------------------
// Check 6c: block-boundary plan swap must take over render state, not restart
// the sources. Covers the M2.5-05a acceptance list: identical plan swaps,
// compatible-parameter swaps, stateful nodes, sample transport, several swaps,
// failed swaps, and the published-swap counter.
// ---------------------------------------------------------------------------

RenderOutcome renderWithSwaps(const std::string& firstPlan, const std::vector<std::string>& swapPlans,
    const std::vector<long long>& swapBlocks, int* swapError = nullptr, std::string* swapMessage = nullptr) {
    RenderOutcome outcome;
    void* engine = ane_engine_create(firstPlan.c_str(), firstPlan.size());
    if (engine == nullptr) { outcome.error = ane_engine_last_error(); return outcome; }
    double info[4] = {0.0, 0.0, 0.0, 0.0};
    ane_engine_plan_info(engine, info, 4);
    outcome.sampleRate = static_cast<int>(info[0]);
    outcome.blockFrames = static_cast<int>(info[1]);
    outcome.channels = static_cast<int>(info[2]);
    outcome.frames = static_cast<long long>(info[3]);
    outcome.samples.assign(static_cast<size_t>(outcome.frames) * static_cast<size_t>(outcome.channels), 0.0f);
    long long rendered = 0;
    long long blockIndex = 0;
    size_t nextSwap = 0;
    while (rendered < outcome.frames) {
        while (nextSwap < swapPlans.size() && blockIndex == swapBlocks[nextSwap]) {
            const int result = ane_engine_swap(engine, swapPlans[nextSwap].c_str(), swapPlans[nextSwap].size());
            if (result != 0) {
                // The caller checks the error code; keep rendering so a rejected
                // swap can be proven not to disturb the running plan.
                if (swapError != nullptr) *swapError = result;
                if (swapMessage != nullptr) *swapMessage = ane_engine_last_error();
            }
            ++nextSwap;
        }
        const long long remaining = outcome.frames - rendered;
        const int count = static_cast<int>(std::min<long long>(outcome.blockFrames, remaining));
        float* target = outcome.samples.data() + static_cast<size_t>(rendered) * static_cast<size_t>(outcome.channels);
        if (ane_engine_render(engine, target, count) != 0) {
            outcome.error = "render failed";
            ane_engine_destroy(engine);
            return outcome;
        }
        rendered += count;
        ++blockIndex;
        ++outcome.blocks;
    }
    ane_engine_stats(engine, outcome.stats, 6);
    outcome.allocations = ane_engine_render_allocations(engine);
    ane_engine_destroy(engine);
    outcome.ok = true;
    return outcome;
}

std::string checkSwapContinuity(const std::string& planDir) {
    // A 330 Hz tone: frame 1280 (block 10) is not a whole cycle boundary, so a
    // phase reset would be visible immediately.
    auto buildTone = [](double level) {
        PlanBuild plan;
        plan.frames = 24000;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("gain", "anae.gain", "0.1.0", {{"gain", level}});
        plan.addConnection("osc", "audioOut", "gain", "audioIn");
        plan.outputNode = "gain";
        return plan.toJson();
    };
    const std::string planA = buildTone(0.45);
    const std::string planB = buildTone(0.225);
    std::ofstream(planDir + "/swap-continuity-a.json", std::ios::binary) << planA;
    std::ofstream(planDir + "/swap-continuity-b.json", std::ios::binary) << planB;
    const RenderOutcome reference = renderPlan(planA);
    expect(reference.ok, "swap continuity reference renders");
    const long long swapBlock = 10;
    const long long swapFrame = swapBlock * 128;

    // 1. Identical plan: must be bit-identical to one uninterrupted render.
    const RenderOutcome identical = renderWithSwaps(planA, {planA}, {swapBlock});
    const double identicalDiff = identical.ok ? maxAbsDifference(identical.samples, reference.samples) : 1.0e9;
    const bool identicalOk = identical.ok && identicalDiff == 0.0 && identical.stats[5] == 1.0;

    // 2. Compatible parameter change: output before the boundary is untouched,
    //    from the boundary on it is exactly the reference scaled by the new
    //    gain (level 0.45 -> 0.225 is an exact factor of two in float).
    const RenderOutcome changed = renderWithSwaps(planA, {planB}, {swapBlock});
    bool changedOk = changed.ok;
    double changedMaxError = 1.0e9;
    double changedMaxErrorLsb = 1.0e9;
    double beforeBoundaryDiff = 1.0e9;
    if (changed.ok) {
        changedMaxError = 0.0;
        changedMaxErrorLsb = 0.0;
        beforeBoundaryDiff = 0.0;
        for (size_t index = 0; index < changed.samples.size(); ++index) {
            const double actual = changed.samples[index];
            const double expected = static_cast<size_t>(index) < static_cast<size_t>(swapFrame)
                ? static_cast<double>(reference.samples[index])
                : static_cast<double>(reference.samples[index]) * 0.5;
            const double error = std::fabs(actual - expected);
            changedMaxError = std::max(changedMaxError, error);
            changedMaxErrorLsb = std::max(changedMaxErrorLsb, error * 32768.0);
            if (static_cast<size_t>(index) < static_cast<size_t>(swapFrame))
                beforeBoundaryDiff = std::max(beforeBoundaryDiff, error);
        }
        changedOk = beforeBoundaryDiff == 0.0 && changedMaxErrorLsb <= 1.0 && changed.stats[5] == 1.0;
    }

    // 3. Stateful graph: noise PRNG, gate events, biquad history, delay line and
    //    sample transport must all survive the swap.
    std::vector<float> ramp(4800);
    for (size_t index = 0; index < ramp.size(); ++index)
        ramp[index] = static_cast<float>(0.4 * static_cast<double>(index) / 4800.0);
    PlanBuild stateful;
    stateful.frames = 24000;
    stateful.assets.push_back(assetJson(1, 48000, 1, ramp));
    stateful.addNode("noise", "anae.white-noise", "0.1.0");
    stateful.addNode("gate", "anae.gate", "0.1.0");
    stateful.addNode("player", "anae.sample-player", "0.2.0", {{"sampleId", 1.0}, {"loop", 1.0}});
    stateful.addNode("mix", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    stateful.addNode("filter", "anae.lowpass", "0.1.0", {{"frequency", 3000.0}, {"resonance", 3.0}});
    stateful.addNode("delay", "anae.delay", "0.1.0", {{"timeMs", 37.0}, {"feedback", 0.35}, {"wet", 0.4}});
    stateful.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.3}});
    stateful.addNode("start-src", "anae.event-source", "0.1.0", {{"atSeconds", 0.02}, {"intervalSeconds", 0.0}, {"count", 1.0}});
    stateful.addConnection("noise", "audioOut", "gate", "audioIn");
    stateful.addConnection("gate", "audioOut", "mix", "in1");
    stateful.addConnection("player", "audioOut", "mix", "in2");
    stateful.addConnection("start-src", "eventOut", "player", "start");
    stateful.addConnection("mix", "audioOut", "filter", "audioIn");
    stateful.addConnection("filter", "audioOut", "delay", "audioIn");
    stateful.addConnection("delay", "audioOut", "level", "audioIn");
    stateful.addTrigger(0.09, "gate", "open");
    stateful.addTrigger(0.31, "gate", "close");
    stateful.outputNode = "level";
    const std::string statefulJson = stateful.toJson();
    std::ofstream(planDir + "/swap-continuity-stateful.json", std::ios::binary) << statefulJson;
    const RenderOutcome statefulReference = renderPlan(statefulJson);
    const RenderOutcome statefulSwapped = renderWithSwaps(statefulJson,
        {statefulJson, statefulJson, statefulJson, statefulJson}, {7, 21, 40, 77});
    const double statefulDiff = (statefulReference.ok && statefulSwapped.ok)
        ? maxAbsDifference(statefulSwapped.samples, statefulReference.samples) : 1.0e9;
    const bool statefulOk = statefulReference.ok && statefulSwapped.ok && statefulDiff == 0.0
        && statefulSwapped.stats[5] == 4.0;

    // 4. Several swaps of the same plan accumulate correctly.
    const RenderOutcome multiple = renderWithSwaps(planA, {planA, planA, planA}, {3, 7, 11});
    const double multipleDiff = multiple.ok ? maxAbsDifference(multiple.samples, reference.samples) : 1.0e9;
    const bool multipleOk = multiple.ok && multipleDiff == 0.0 && multiple.stats[5] == 3.0;

    // 5. A rejected swap (invalid JSON, then an invalid parameter) must leave the
    //    running plan and its state untouched.
    int firstSwapError = 0;
    std::string firstSwapMessage;
    const RenderOutcome afterBadJson = renderWithSwaps(planA, {"{\"schemaVersion\":\"anae-native-plan/1\""},
        {swapBlock}, &firstSwapError, &firstSwapMessage);
    PlanBuild invalidParameter;
    invalidParameter.frames = 24000;
    invalidParameter.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 330.0}});
    invalidParameter.addNode("gain", "anae.gain", "0.1.0", {{"gain", 0.45}});
    invalidParameter.addNode("effect", "anae.reverb", "0.1.0", {{"tailSeconds", -1.0}, {"wet", 0.5}});
    invalidParameter.addConnection("osc", "audioOut", "gain", "audioIn");
    invalidParameter.addConnection("gain", "audioOut", "effect", "audioIn");
    invalidParameter.outputNode = "effect";
    const std::string invalidParameterJson = invalidParameter.toJson();
    int secondSwapError = 0;
    std::string secondSwapMessage;
    const RenderOutcome afterBadParameter = renderWithSwaps(planA, {invalidParameterJson},
        {swapBlock}, &secondSwapError, &secondSwapMessage);
    const double badJsonDiff = afterBadJson.ok ? maxAbsDifference(afterBadJson.samples, reference.samples) : 1.0e9;
    const double badParameterDiff = afterBadParameter.ok
        ? maxAbsDifference(afterBadParameter.samples, reference.samples) : 1.0e9;
    const bool failedSwapOk = firstSwapError != 0 && secondSwapError != 0
        && firstSwapMessage.find("INVALID_SCHEMA") != std::string::npos
        && secondSwapMessage.find("INVALID_GRAPH") != std::string::npos
        && badJsonDiff == 0.0 && badParameterDiff == 0.0
        && afterBadJson.ok && afterBadJson.stats[5] == 0.0
        && afterBadParameter.ok && afterBadParameter.stats[5] == 0.0;

    const bool ok = identicalOk && changedOk && statefulOk && multipleOk && failedSwapOk;
    expect(ok, "plan swap takes over render state and rejects bad plans");
    return jsonObject({
        boolField("passed", ok),
        numField("swapBlock", static_cast<double>(swapBlock)),
        numField("swapFrame", static_cast<double>(swapFrame)),
        stringField("identicalPlan", jsonObject({
            boolField("passed", identicalOk),
            numField("maxAbsDifference", identicalDiff),
            boolField("byteIdentical", identicalDiff == 0.0),
            numField("swapsPublished", identical.ok ? identical.stats[5] : -1.0),
        })),
        stringField("gainOnlyChange", jsonObject({
            boolField("passed", changedOk),
            numField("maxAbsErrorLsb", changedMaxErrorLsb),
            numField("maxAbsErrorBeforeBoundary", beforeBoundaryDiff),
            numField("expectedBoundarySample", reference.ok ? static_cast<double>(reference.samples[static_cast<size_t>(swapFrame)]) * 0.5 : 0.0),
            numField("actualBoundarySample", changed.ok ? changed.samples[static_cast<size_t>(swapFrame)] : 0.0),
            numField("swapsPublished", changed.ok ? changed.stats[5] : -1.0),
        })),
        stringField("statefulNodes", jsonObject({
            boolField("passed", statefulOk),
            numField("maxAbsDifference", statefulDiff),
            numField("swapsPublished", statefulSwapped.ok ? statefulSwapped.stats[5] : -1.0),
        })),
        stringField("multipleSwaps", jsonObject({
            boolField("passed", multipleOk),
            numField("maxAbsDifference", multipleDiff),
            numField("swapsPublished", multiple.ok ? multiple.stats[5] : -1.0),
        })),
        stringField("failedSwaps", jsonObject({
            boolField("passed", failedSwapOk),
            numField("invalidJsonExit", static_cast<double>(firstSwapError)),
            stringField("invalidJsonError", firstSwapMessage),
            numField("invalidParameterExit", static_cast<double>(secondSwapError)),
            stringField("invalidParameterError", secondSwapMessage),
            boolField("statePreservedAfterInvalidJson", badJsonDiff == 0.0),
            boolField("statePreservedAfterInvalidParameter", badParameterDiff == 0.0),
        })),
    });
}


// ---------------------------------------------------------------------------
// Check 7b: plan-swap duration semantics (M2.5-05b).
//
// A successful `ane_engine_swap` publishes the replacement plan together with
// its duration: `ane_engine_plan_info` reports the new `frames` as soon as the
// call returns, and the render path applies that duration at the engine-global
// playback position for the 8 ms tail fade and the past-the-end silence. The
// playback position itself is not reset by a swap. Scenarios below are the
// M2.5-05b acceptance list: lengthen, shorten, shorten behind the playback
// position, a block that crosses the new end, consecutive swaps, rejected
// swaps, identical-plan swaps, gain-only swaps and two-instance isolation.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// M2.5-05c: block-schedule independence.
//
// The node graph stops at the published end (ABI.md, "Swap duration"), so a
// block that straddles the end and a block that starts exactly at the end must
// leave the same oscillator / event / sample cursors behind. Two schedules
// submit the same 576 frames to a 512-frame plan, swap to the same 1024-frame
// plan and then render the same window:
//
//   A: 128 + 128 + 128 + 64 + 128   (block 4 straddles frame 512)
//   B: 128 + 128 + 128 + 128 + 64   (block 5 starts exactly at frame 512)
//
// The independent probe work/m2-5-native-binding/probe-tl-05b-06a.py pins the
// same case; before the fix the first 64 samples after the swap differed by up
// to 0.88403124 because the straddling block advanced the node graph to 576.
// ---------------------------------------------------------------------------
struct ScheduleHarness {
    void* handle = nullptr;
    int channels = 1;
    std::vector<float> samples;

    bool open(const std::string& json) {
        handle = ane_engine_create(json.c_str(), json.size());
        if (handle == nullptr) return false;
        double info[4] = {0.0, 0.0, 0.0, 0.0};
        ane_engine_plan_info(handle, info, 4);
        channels = static_cast<int>(info[2]);
        samples.clear();
        return true;
    }
    bool render(int frames) {
        const size_t start = samples.size();
        samples.resize(start + static_cast<size_t>(frames) * static_cast<size_t>(channels), 0.0f);
        return ane_engine_render(handle, samples.data() + start, frames) == 0;
    }
    bool renderSchedule(const std::vector<int>& blocks) {
        for (int block : blocks) {
            if (!render(block)) return false;
        }
        return true;
    }
    bool swapTo(const std::string& json) { return ane_engine_swap(handle, json.c_str(), json.size()) == 0; }
    double planFrames() {
        double info[4] = {0.0, 0.0, 0.0, 0.0};
        ane_engine_plan_info(handle, info, 4);
        return info[3];
    }
    unsigned allocations() const { return ane_engine_render_allocations(handle); }
    ~ScheduleHarness() { if (handle != nullptr) ane_engine_destroy(handle); }
};

std::string checkSwapBlockSchedules(const std::string& planDir) {
    // Both schedules submit 576 frames before the swap.
    const std::initializer_list<int> straddling = {128, 128, 128, 64, 128};
    const std::initializer_list<int> splitAtEnd = {128, 128, 128, 128, 64};

    struct ScheduleResult {
        bool ok = false;
        std::vector<float> before;
        std::vector<float> after;
        double reportedFrames = -1.0;
        unsigned allocations = 1;
    };

    auto runSchedule = [](const std::string& from, const std::string& to, std::initializer_list<int> blocks) {
        ScheduleResult result;
        ScheduleHarness harness;
        if (!harness.open(from)) return result;
        if (!harness.renderSchedule(blocks)) return result;
        result.before = harness.samples;
        if (!harness.swapTo(to)) return result;
        result.reportedFrames = harness.planFrames();
        if (!harness.render(128)) return result;
        if (harness.samples.size() < result.before.size()) return result;
        result.after.assign(harness.samples.begin() + static_cast<std::ptrdiff_t>(result.before.size()),
            harness.samples.end());
        result.allocations = harness.allocations();
        if (harness.samples.size() != result.before.size() + result.after.size()) return result;
        result.ok = true;
        return result;
    };

    auto maxDifference = [](const std::vector<float>& left, const std::vector<float>& right,
        size_t leftOffset, size_t count) {
        if (left.size() < leftOffset + count || right.size() < count) return 1.0e9;
        double maximum = 0.0;
        for (size_t index = 0; index < count; ++index) {
            maximum = std::max(maximum, std::fabs(static_cast<double>(left[leftOffset + index])
                - static_cast<double>(right[index])));
        }
        return maximum;
    };
    auto maxDifferenceAll = [](const std::vector<float>& left, const std::vector<float>& right) {
        if (left.size() != right.size()) return 1.0e9;
        double maximum = 0.0;
        for (size_t index = 0; index < left.size(); ++index) {
            maximum = std::max(maximum, std::fabs(static_cast<double>(left[index])
                - static_cast<double>(right[index])));
        }
        return maximum;
    };

    auto buildTone = [](long long frames) {
        PlanBuild plan;
        plan.frames = frames;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.45}});
        plan.addConnection("osc", "audioOut", "level", "audioIn");
        plan.outputNode = "level";
        return plan.toJson();
    };
    // The close trigger at frame 520 sits past the old 512-frame end. A
    // straddling block used to consume it before the swap, which left the gate
    // closed in one schedule and open in the other.
    auto buildGate = [](long long frames) {
        PlanBuild plan;
        plan.frames = frames;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 220.0}});
        plan.addNode("gate", "anae.gate", "0.1.0");
        plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.4}});
        plan.addConnection("osc", "audioOut", "gate", "audioIn");
        plan.addConnection("gate", "audioOut", "level", "audioIn");
        plan.addTrigger(0.002, "gate", "open");
        plan.addTrigger(520.0 / 48000.0, "gate", "close");
        plan.outputNode = "level";
        return plan.toJson();
    };
    // The 0.1 s sample is still playing at frame 512, so a straddling block used
    // to advance its playback position 64 frames further than a block at the end.
    auto buildSample = [](long long frames) {
        PlanBuild plan;
        plan.frames = frames;
        std::vector<float> pcm(4800);
        for (size_t index = 0; index < pcm.size(); ++index) {
            pcm[index] = 0.25f * static_cast<float>(std::sin(
                6.28318530717958647692 * 220.0 * static_cast<double>(index) / 48000.0));
        }
        plan.assets.push_back(assetJson(1, 48000, 1, pcm));
        plan.addNode("player", "anae.sample-player", "0.2.0", {{"sampleId", 1.0}, {"loop", 0.0}});
        plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.5}});
        plan.addConnection("player", "audioOut", "level", "audioIn");
        plan.addTrigger(0.0, "player", "start");
        plan.outputNode = "level";
        return plan.toJson();
    };
    // Biquad history and delay-line content are copied by a swap as well.
    auto buildFilteredDelay = [](long long frames) {
        PlanBuild plan;
        plan.frames = frames;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("lp", "anae.lowpass", "0.1.0", {{"frequency", 1200.0}, {"resonance", 3.0}});
        plan.addNode("echo", "anae.delay", "0.1.0", {{"timeMs", 40.0}, {"feedback", 0.35}, {"wet", 0.5}});
        plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.6}});
        plan.addConnection("osc", "audioOut", "lp", "audioIn");
        plan.addConnection("lp", "audioOut", "echo", "audioIn");
        plan.addConnection("echo", "audioOut", "level", "audioIn");
        plan.outputNode = "level";
        return plan.toJson();
    };

    const std::string tone512 = buildTone(512);
    const std::string tone1024 = buildTone(1024);
    const std::string gate512 = buildGate(512);
    const std::string gate1024 = buildGate(1024);
    const std::string sample512 = buildSample(512);
    const std::string sample1024 = buildSample(1024);
    const std::string filtered512 = buildFilteredDelay(512);
    const std::string filtered1024 = buildFilteredDelay(1024);
    std::ofstream(planDir + "/swap-blocks-tone-from.json", std::ios::binary) << tone512;
    std::ofstream(planDir + "/swap-blocks-tone-to.json", std::ios::binary) << tone1024;
    std::ofstream(planDir + "/swap-blocks-gate-from.json", std::ios::binary) << gate512;
    std::ofstream(planDir + "/swap-blocks-gate-to.json", std::ios::binary) << gate1024;
    std::ofstream(planDir + "/swap-blocks-sample-from.json", std::ios::binary) << sample512;
    std::ofstream(planDir + "/swap-blocks-sample-to.json", std::ios::binary) << sample1024;

    const RenderOutcome continuous1024 = renderPlan(tone1024);
    expect(continuous1024.ok, "swap block schedules: reference render");

    struct Family {
        const char* name;
        std::string from;
        std::string to;
        const char* state;
    };
    const Family families[] = {
        {"tone", tone512, tone1024, "oscillator phase"},
        {"gate", gate512, gate1024, "event cursor and gate state"},
        {"sample", sample512, sample1024, "sample playback position"},
        {"filteredDelay", filtered512, filtered1024, "biquad history and delay line"},
    };

    std::vector<std::string> cases;
    double toneAfterSwapOffset512 = 1.0e9;
    for (const Family& family : families) {
        const ScheduleResult first = runSchedule(family.from, family.to, straddling);
        const ScheduleResult second = runSchedule(family.from, family.to, splitAtEnd);
        const double beforeDiff = (first.ok && second.ok)
            ? maxDifferenceAll(first.before, second.before) : 1.0e9;
        const double afterDiff = (first.ok && second.ok)
            ? maxDifferenceAll(first.after, second.after) : 1.0e9;
        const bool ok = first.ok && second.ok
            && beforeDiff == 0.0 && afterDiff == 0.0
            && first.reportedFrames == 1024.0 && second.reportedFrames == 1024.0
            && first.allocations == 0 && second.allocations == 0;
        if (std::string(family.name) == "tone" && continuous1024.ok && first.ok) {
            // Bonus anchor: node state resumes from the paused clock (512) while
            // the output envelope follows the playback position (576), so every
            // post-swap sample equals the continuous 1024 render at frames
            // 512.. scaled by the envelope evaluated at 576... This pins the ABI
            // boundary in both directions: the graph clock stopped at the old
            // end, but the position (and therefore the tail fade) did not.
            const double fadeFrames = 0.008 * 48000.0;
            double maximum = 0.0;
            for (size_t index = 0; index < first.after.size(); ++index) {
                const double globalFrame = 576.0 + static_cast<double>(index);
                double gain = 1.0;
                if (globalFrame <= 0.0) {
                    gain = 0.0;
                } else if (globalFrame < fadeFrames) {
                    gain = globalFrame / fadeFrames;
                }
                const double remaining = 1024.0 - globalFrame;
                if (remaining < fadeFrames) {
                    const double tail = remaining > 0.0 ? remaining / fadeFrames : 0.0;
                    if (tail < gain) gain = tail;
                }
                const size_t refIndex = 512 + index;
                if (refIndex >= continuous1024.samples.size()) { maximum = 1.0e9; break; }
                const double expected = static_cast<double>(continuous1024.samples[refIndex]) * gain;
                maximum = std::max(maximum,
                    std::fabs(static_cast<double>(first.after[index]) - expected));
            }
            toneAfterSwapOffset512 = maximum;
        }
        expect(ok, "swap block schedules leave the same node state");
        cases.push_back(jsonObject({
            stringField("case", family.name),
            stringField("stateCarried", family.state),
            boolField("passed", ok),
            numField("beforeSwapMaxAbsDifference", beforeDiff),
            numField("afterSwapMaxAbsDifference", afterDiff),
            numField("reportedFramesA", first.reportedFrames),
            numField("reportedFramesB", second.reportedFrames),
            numField("samplesComparedAfterSwap", first.ok ? static_cast<double>(first.after.size()) : 0.0),
            numField("renderAllocationsA", static_cast<double>(first.allocations)),
            numField("renderAllocationsB", static_cast<double>(second.allocations)),
        }));
    }

    // The expected value is rebuilt in double precision while the engine
    // multiplies the float sample by the float gain, so allow float rounding
    // (one 16-bit LSB is 3.05e-5; the reading is ~2e-8).
    const bool offsetOk = toneAfterSwapOffset512 <= 1.0e-6;
    expect(offsetOk, "swap block schedules: audio resumes from the paused node clock");
    cases.push_back(jsonObject({
        stringField("case", "resumeFromPausedClock"),
        boolField("passed", offsetOk),
        numField("nodeClockAtSwap", 512),
        numField("playbackPositionAtSwap", 576),
        numField("maxAbsDifferenceVsEnvelopeAdjustedContinuousRenderFrames512On", toneAfterSwapOffset512),
    }));

    return jsonObject({
        stringField("harness", "ScheduleHarness"),
        field("schedules", "[[128,128,128,64,128],[128,128,128,128,64]]"),
        numField("swapFrame", 576),
        numField("oldPlanFrames", 512),
        numField("newPlanFrames", 1024),
        field("cases", jsonArray(cases)),
    });
}

// ---------------------------------------------------------------------------
// M2.5-05d: fractional delay times.
//
// Chrome keeps a DelayNode's delay time in seconds and reads the delay line with
// linear interpolation, so 10 ms (480 frames) and 10.0078125 ms (480.375 frames)
// produce different audio. Before the fix the native engine rounded the delay to
// an integer at node creation, so both parameters rendered identically.
//
// The gate opens at frame 480 and stays open for one frame, so a fully wet delay
// shows: 10 ms -> one tap at 960; 10.0078125 ms -> taps at 960/961 split
// 0.625/0.375; with feedback 0.3 the wet tap lands at 480 + (1920 - 128) and the
// echo train repeats at 1920 (fractional: 1920.375).
// ---------------------------------------------------------------------------
std::string checkFractionalDelay(const std::string& planDir) {
    const int gateFrame = 480;
    auto buildPulse = [](double timeMs, double feedback, double wet, long long frames = 4800) {
        PlanBuild plan;
        plan.frames = frames;
        plan.addNode("tone", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("gate", "anae.gate", "0.1.0");
        plan.addNode("echo", "anae.delay", "0.1.0",
            {{"timeMs", timeMs}, {"feedback", feedback}, {"wet", wet}});
        plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.9}});
        plan.addConnection("tone", "audioOut", "gate", "audioIn");
        plan.addConnection("gate", "audioOut", "echo", "audioIn");
        plan.addConnection("echo", "audioOut", "level", "audioIn");
        plan.addTrigger(0.01, "gate", "open");
        plan.addTrigger(0.01 + 1.0 / 48000.0, "gate", "close");
        plan.outputNode = "level";
        return plan.toJson();
    };

    auto firstAbove = [](const RenderOutcome& outcome, long long start, double threshold) {
        for (size_t frame = static_cast<size_t>(std::max<long long>(0, start));
             frame < outcome.samples.size(); ++frame) {
            if (std::fabs(static_cast<double>(outcome.samples[frame])) > threshold)
                return static_cast<long long>(frame);
        }
        return -1LL;
    };
    auto valueAt = [](const RenderOutcome& outcome, long long frame) {
        if (frame < 0 || static_cast<size_t>(frame) >= outcome.samples.size()) return 0.0;
        return static_cast<double>(outcome.samples[static_cast<size_t>(frame)]);
    };
    auto energyBetween = [&](const RenderOutcome& outcome, long long begin, long long end) {
        double total = 0.0;
        for (long long frame = begin; frame < end; ++frame) total += std::fabs(valueAt(outcome, frame));
        return total;
    };

    const std::string integerPlan = buildPulse(10.0, 0.0, 1.0);
    const std::string fractionalPlan = buildPulse(10.0078125, 0.0, 1.0);
    const std::string dryWetPlan = buildPulse(10.0078125, 0.0, 0.5);
    const std::string feedbackInteger = buildPulse(40.0, 0.3, 1.0);
    const std::string feedbackFractional = buildPulse(40.0078125, 0.3, 1.0);
    std::ofstream(planDir + "/fractional-delay-integer.json", std::ios::binary) << integerPlan;
    std::ofstream(planDir + "/fractional-delay-fractional.json", std::ios::binary) << fractionalPlan;
    std::ofstream(planDir + "/fractional-delay-drywet.json", std::ios::binary) << dryWetPlan;
    std::ofstream(planDir + "/fractional-delay-feedback-int.json", std::ios::binary) << feedbackInteger;
    std::ofstream(planDir + "/fractional-delay-feedback-frac.json", std::ios::binary) << feedbackFractional;

    const RenderOutcome integer = renderPlan(integerPlan);
    const RenderOutcome fractional = renderPlan(fractionalPlan);
    const RenderOutcome dryWet = renderPlan(dryWetPlan);
    const RenderOutcome feedbackInt = renderPlan(feedbackInteger);
    const RenderOutcome feedbackFrac = renderPlan(feedbackFractional);
    expect(integer.ok && fractional.ok && dryWet.ok && feedbackInt.ok && feedbackFrac.ok,
        "fractional delay references render");

    // 1. Integer 10 ms: a single tap 480 frames after the gate, full amplitude
    //    (the delay is fully wet, so there is no dry pulse).
    const long long integerTap = firstAbove(integer, 0, 1.0e-4);
    const double tapAmplitude = std::fabs(valueAt(integer, integerTap));
    const bool integerOk = integerTap == gateFrame + 480
        && tapAmplitude > 0.1
        && std::fabs(valueAt(integer, integerTap + 1)) <= 1.0e-6;

    // 2. Fractional 10.0078125 ms: the same tap position but split 0.625/0.375
    //    across frames 960 and 961 (linear interpolation).
    const long long fractionalTap = firstAbove(fractional, 0, 1.0e-4);
    const double tapA = std::fabs(valueAt(fractional, fractionalTap));
    const double tapB = std::fabs(valueAt(fractional, fractionalTap + 1));
    const double splitTotal = tapA + tapB;
    const bool fractionalOk = fractionalTap == gateFrame + 480
        && std::fabs(tapA - 0.625 * tapAmplitude) < 0.02
        && std::fabs(tapB - 0.375 * tapAmplitude) < 0.02
        && std::fabs(splitTotal - tapAmplitude) < 0.02;

    // 3. The two parameters must produce different audio: the original bug made
    //    the two renders byte-identical.
    double parameterDifference = 0.0;
    const size_t compareCount = std::min(integer.samples.size(), fractional.samples.size());
    for (size_t index = 0; index < compareCount; ++index) {
        parameterDifference = std::max(parameterDifference,
            std::fabs(static_cast<double>(integer.samples[index])
                - static_cast<double>(fractional.samples[index])));
    }
    const bool parametersDiffer = parameterDifference > 0.1;

    // 4. Dry/wet parallel: wet 0.5 keeps a dry pulse at the gate and a wet tap
    //    at 480 frames, each at half the fully wet amplitude.
    const long long dryWetPulse = firstAbove(dryWet, 0, 1.0e-4);
    const double dryPulse = std::fabs(valueAt(dryWet, dryWetPulse));
    const double wetTap = energyBetween(dryWet, gateFrame + 480, gateFrame + 482);
    const bool dryWetOk = dryWetPulse == gateFrame
        && std::fabs(dryPulse - 0.5 * tapAmplitude) < 0.02
        && std::fabs(wetTap - 0.5 * tapAmplitude) < 0.02;

    // 5. Feedback taps: first wet echo at gate + (time - 128), then an echo train
    //    at `time`; fractional times spread the echo over neighbouring frames.
    const long long fbIntWet = firstAbove(feedbackInt, gateFrame + 64, 1.0e-4);
    const long long fbIntEcho = firstAbove(feedbackInt, fbIntWet + 64, 1.0e-4);
    const long long fbFracWet = firstAbove(feedbackFrac, gateFrame + 64, 1.0e-4);
    const long long fbFracEcho = firstAbove(feedbackFrac, fbFracWet + 64, 1.0e-4);
    const double fbFracWetEnergy = energyBetween(feedbackFrac, fbFracWet, fbFracWet + 2);
    const double fbFracEchoEnergy = energyBetween(feedbackFrac, fbFracEcho, fbFracEcho + 4);
    const bool feedbackOk = fbIntWet == gateFrame + 1920 - 128
        && fbIntEcho - fbIntWet == 1920
        && fbFracWet == gateFrame + 1920 - 128
        && fbFracEcho - fbFracWet == 1920
        && std::fabs(fbFracWetEnergy - tapAmplitude) < 0.02
        && fbFracEchoEnergy > 1.0e-4;

    // 6. Short render calls on the 128-frame plan must match the canonical split.
    const std::string shortBlockPlan = buildPulse(10.0078125, 0.0, 1.0, 1024);
    ScheduleHarness shortCalls;
    bool shortOk = shortCalls.open(shortBlockPlan) && shortCalls.render(64) && shortCalls.render(32)
        && shortCalls.render(32) && shortCalls.render(128);
    const RenderOutcome shortReference = renderPlan(shortBlockPlan);
    if (shortOk && shortReference.ok) {
        const size_t count = std::min<size_t>(256, shortReference.samples.size());
        for (size_t index = 0; index < count; ++index) {
            if (shortCalls.samples[index] != shortReference.samples[index]) { shortOk = false; break; }
        }
    } else {
        shortOk = false;
    }

    // 7. Swap history: a compatible swap must carry the fractional delay line.
    ScheduleHarness swapped;
    bool swapOk = swapped.open(fractionalPlan) && swapped.render(128) && swapped.swapTo(fractionalPlan)
        && swapped.render(128);
    if (swapOk && fractional.ok) {
        const size_t count = std::min<size_t>(256, fractional.samples.size());
        for (size_t index = 0; index < count; ++index) {
            if (swapped.samples[index] != fractional.samples[index]) { swapOk = false; break; }
        }
    } else {
        swapOk = false;
    }

    const bool passed = integerOk && fractionalOk && parametersDiffer && dryWetOk
        && feedbackOk && shortOk && swapOk;
    expect(passed, "fractional delay: integer/fractional taps, feedback, dry/wet, short calls, swap");

    return jsonObject({
        stringField("harness", "gate pulse through anae.delay"),
        boolField("passed", passed),
        field("cases", jsonArray({
            jsonObject({
                stringField("case", "integer-10ms"),
                boolField("passed", integerOk),
                numField("tapFrame", static_cast<double>(integerTap)),
                numField("tapAmplitude", tapAmplitude),
            }),
            jsonObject({
                stringField("case", "fractional-10.0078125ms"),
                boolField("passed", fractionalOk),
                numField("tapFrame", static_cast<double>(fractionalTap)),
                numField("tapFrameNext", tapB),
                numField("tapSplitA", tapA),
                numField("tapSplitB", tapB),
                numField("tapSplitTotal", splitTotal),
            }),
            jsonObject({
                stringField("case", "parameters-produce-different-audio"),
                boolField("passed", parametersDiffer),
                numField("maxAbsDifference", parameterDifference),
            }),
            jsonObject({
                stringField("case", "dry-wet-parallel"),
                boolField("passed", dryWetOk),
                numField("dryPulseFrame", static_cast<double>(dryWetPulse)),
                numField("dryPulse", dryPulse),
                numField("wetTapEnergy", wetTap),
            }),
            jsonObject({
                stringField("case", "feedback-taps"),
                boolField("passed", feedbackOk),
                numField("integerFirstWetFrame", static_cast<double>(fbIntWet - gateFrame)),
                numField("integerEchoInterval", static_cast<double>(fbIntEcho - fbIntWet)),
                numField("fractionalFirstWetFrame", static_cast<double>(fbFracWet - gateFrame)),
                numField("fractionalEchoInterval", static_cast<double>(fbFracEcho - fbFracWet)),
                numField("fractionalWetEnergy", fbFracWetEnergy),
                numField("fractionalEchoEnergy", fbFracEchoEnergy),
            }),
            jsonObject({
                stringField("case", "short-render-calls"),
                boolField("passed", shortOk),
            }),
            jsonObject({
                stringField("case", "swap-keeps-delay-line"),
                boolField("passed", swapOk),
            }),
        })),
    });
}

std::string checkDelayHistory(const std::string& planDir) {
    constexpr int kRate = 48000;
    constexpr long long kSwapFrame = 2048;
    // Public module range: anae.delay@0.1.0 timeMs max = 1000 ms. At 48 kHz the
    // engine sizes the ring to 48 000 frames plus two interpolation frames.
    constexpr int kExpectedCapacity = 48002;
    // 999.984375 ms = 47999.25 frames. The value must survive the plan writer's
    // %.9g number format exactly, otherwise the engine would render a slightly
    // different delay than the piecewise model below.
    constexpr double kMaxFractionalMs = 999.984375;

    struct Segment {
        double timeMs;
        double feedback;
        double wet;
    };

    auto buildDelayPlan = [](const Segment& segment, long long frames) {
        PlanBuild plan;
        plan.frames = frames;
        plan.addNode("tone", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("pre", "anae.gain", "0.1.0", {{"gain", 0.35}});
        plan.addNode("echo", "anae.delay", "0.1.0",
            {{"timeMs", segment.timeMs}, {"feedback", segment.feedback}, {"wet", segment.wet}});
        plan.addConnection("tone", "audioOut", "pre", "audioIn");
        plan.addConnection("pre", "audioOut", "echo", "audioIn");
        plan.outputNode = "echo";
        return plan.toJson();
    };

    // `pre` output: float(sin(2*pi*phase)) * 0.35 in float32, the same phase
    // rule as processOsc's analytic path. Used as the piecewise model input
    // because the engine's fade envelope is applied after the graph.
    auto delayInput = [](long long frames) {
        std::vector<float> samples(static_cast<size_t>(frames));
        double phase = 0.0;
        // Exactly the increment processOsc uses: frequency * (1 / sampleRate).
        const double increment = 330.0 * (1.0 / static_cast<double>(kRate));
        for (long long frame = 0; frame < frames; ++frame) {
            const float oscillator = static_cast<float>(std::sin(2.0 * kPi * phase));
            samples[static_cast<size_t>(frame)] = oscillator * 0.35f;
            phase += increment;
            phase -= std::floor(phase);
        }
        return samples;
    };

    struct Taps {
        double wet;
        double loop;
    };
    auto tapsFor = [](const Segment& segment) {
        const double timeFrames = std::max(1.0, segment.timeMs * static_cast<double>(kRate) / 1000.0);
        if (segment.feedback > 0.0) {
            const double wet = std::max(128.0, timeFrames - 128.0);
            return Taps{wet, wet + 128.0};
        }
        return Taps{timeFrames, timeFrames};
    };

    // Piecewise delay-loop model: `first` runs up to `firstFrames`, `second`
    // applies afterwards (same ring, same input). Mirrors processDelay with
    // float32 storage and the reference feedback compensation.
    auto modelPiecewise = [&](const std::vector<float>& input, const Segment& first, long long firstFrames,
                              const Segment& second, int capacity) {
        const Taps firstTaps = tapsFor(first);
        const Taps secondTaps = tapsFor(second);
        const float wetFirst = static_cast<float>(first.wet);
        const float dryFirst = 1.0f - wetFirst;
        const float feedbackFirst = static_cast<float>(first.feedback);
        const float wetSecond = static_cast<float>(second.wet);
        const float drySecond = 1.0f - wetSecond;
        const float feedbackSecond = static_cast<float>(second.feedback);
        std::vector<float> line(static_cast<size_t>(capacity), 0.0f);
        std::vector<float> samples(input.size(), 0.0f);
        const double capacityDouble = static_cast<double>(capacity);
        int writeIndex = 0;
        for (size_t frame = 0; frame < input.size(); ++frame) {
            const bool firstSegment = static_cast<long long>(frame) < firstFrames;
            const double wetDelay = firstSegment ? firstTaps.wet : secondTaps.wet;
            const double loopDelay = firstSegment ? firstTaps.loop : secondTaps.loop;
            const float wet = firstSegment ? wetFirst : wetSecond;
            const float dry = firstSegment ? dryFirst : drySecond;
            const float feedback = firstSegment ? feedbackFirst : feedbackSecond;

            double wetPosition = static_cast<double>(writeIndex) - wetDelay;
            while (wetPosition < 0.0) wetPosition += capacityDouble;
            const int wetA = static_cast<int>(wetPosition);
            const double wetFraction = wetPosition - static_cast<double>(wetA);
            const int wetB = (wetA + 1 >= capacity) ? 0 : wetA + 1;
            double loopPosition = static_cast<double>(writeIndex) - loopDelay;
            while (loopPosition < 0.0) loopPosition += capacityDouble;
            const int loopA = static_cast<int>(loopPosition);
            const double loopFraction = loopPosition - static_cast<double>(loopA);
            const int loopB = (loopA + 1 >= capacity) ? 0 : loopA + 1;

            const float wetAValue = line[static_cast<size_t>(wetA)];
            const float wetBValue = line[static_cast<size_t>(wetB)];
            const float delayed = wetFraction == 0.0
                ? wetAValue
                : static_cast<float>(static_cast<double>(wetAValue)
                    + (static_cast<double>(wetBValue) - static_cast<double>(wetAValue)) * wetFraction);
            const float loopAValue = line[static_cast<size_t>(loopA)];
            const float loopBValue = line[static_cast<size_t>(loopB)];
            const float loopSample = loopFraction == 0.0
                ? loopAValue
                : static_cast<float>(static_cast<double>(loopAValue)
                    + (static_cast<double>(loopBValue) - static_cast<double>(loopAValue)) * loopFraction);

            const float frameInput = input[frame];
            samples[frame] = wet * delayed + dry * frameInput;
            line[static_cast<size_t>(writeIndex)] = frameInput + feedback * loopSample;
            ++writeIndex;
            if (writeIndex >= capacity) writeIndex = 0;
        }
        return samples;
    };

    auto maxDifference = [](const std::vector<float>& left, size_t leftOffset,
                            const std::vector<float>& right, size_t rightOffset, size_t count) {
        if (leftOffset + count > left.size() || rightOffset + count > right.size()) return 1.0e9;
        double maximum = 0.0;
        for (size_t index = 0; index < count; ++index) {
            maximum = std::max(maximum, std::fabs(static_cast<double>(left[leftOffset + index])
                - static_cast<double>(right[rightOffset + index])));
        }
        return maximum;
    };
    auto peakOf = [](const std::vector<float>& samples, size_t offset, size_t count) {
        double peak = 0.0;
        for (size_t index = 0; index < count && offset + index < samples.size(); ++index)
            peak = std::max(peak, std::fabs(static_cast<double>(samples[offset + index])));
        return peak;
    };

    struct CaseResult {
        std::string name;
        bool passed = false;
        double maxDifference = 1.0e9;
        double peakAfterSwap = 0.0;
        double swapMicroseconds = 0.0;
        unsigned allocations = 1;
    };
    std::vector<CaseResult> cases;

    // Swap `from` at `swapFrame` (rendered in 128-frame blocks) and return the
    // first block after the swap; `continuous` renders the replacement from the
    // instance start to the same frame.
    auto runContinuousSwap = [&](const std::string& name, const std::string& fromPlan,
                                 const std::string& toPlan, long long swapFrame,
                                 std::vector<float>& afterSwap, unsigned& allocations,
                                 double& swapMicroseconds) {
        CaseResult result;
        result.name = name;
        ScheduleHarness swapped;
        if (!swapped.open(fromPlan)) return result;
        const long long blocksBefore = swapFrame / 128;
        if (!swapped.renderSchedule(std::vector<int>(static_cast<size_t>(blocksBefore), 128))) return result;
        const auto swapStart = std::chrono::steady_clock::now();
        const bool swappedOk = swapped.swapTo(toPlan);
        const auto swapEnd = std::chrono::steady_clock::now();
        result.swapMicroseconds = std::chrono::duration<double, std::micro>(swapEnd - swapStart).count();
        if (!swappedOk) return result;
        if (!swapped.render(128)) return result;

        ScheduleHarness control;
        if (!control.open(toPlan)) return result;
        if (!control.renderSchedule(std::vector<int>(static_cast<size_t>(blocksBefore + 1), 128))) return result;
        const size_t beforeCount = static_cast<size_t>(blocksBefore * 128);
        afterSwap.assign(swapped.samples.begin() + static_cast<std::ptrdiff_t>(beforeCount), swapped.samples.end());
        const std::vector<float> expected(control.samples.begin() + static_cast<std::ptrdiff_t>(beforeCount),
            control.samples.end());
        result.maxDifference = maxDifference(afterSwap, 0, expected, 0, 128);
        result.peakAfterSwap = peakOf(afterSwap, 0, 128);
        allocations = swapped.allocations();
        result.allocations = allocations;
        swapMicroseconds = result.swapMicroseconds;
        result.passed = swapped.samples.size() == static_cast<size_t>((blocksBefore + 1) * 128)
            && control.samples.size() == static_cast<size_t>((blocksBefore + 1) * 128)
            && result.maxDifference == 0.0 && result.peakAfterSwap > 0.1 && allocations == 0;
        return result;
    };

    // 1. Same value, 2. lengthen, 3. shorten: no feedback, fully wet. The
    //    replacement rendered from the start is the sample-exact reference.
    {
        struct ContinuousCase {
            const char* name;
            Segment from;
            Segment to;
        };
        const ContinuousCase continuousCases[] = {
            {"same-value", {10.0078125, 0.0, 1.0}, {10.0078125, 0.0, 1.0}},
            {"lengthen", {10.0078125, 0.0, 1.0}, {40.0078125, 0.0, 1.0}},
            {"shorten", {40.0078125, 0.0, 1.0}, {10.0078125, 0.0, 1.0}},
            {"fractional-to-fractional", {13.328125, 0.0, 1.0}, {21.7578125, 0.0, 1.0}},
        };
        for (const ContinuousCase& item : continuousCases) {
            std::vector<float> afterSwap;
            unsigned allocations = 1;
            double swapMicroseconds = 0.0;
            CaseResult result = runContinuousSwap(item.name, buildDelayPlan(item.from, 24000),
                buildDelayPlan(item.to, 24000), kSwapFrame, afterSwap, allocations, swapMicroseconds);
            cases.push_back(result);
        }
    }

    // 4. Ring-buffer boundary: the source plan has already wrapped its ring
    //    (49 152 > 48 002 frames) before the swap to the module maximum. The
    //    old plan must have kept the history the new tap reads.
    {
        CaseResult result;
        result.name = "ring-boundary";
        const long long swapFrame = 49152;
        const long long frames = 50000;
        std::vector<float> afterSwap;
        unsigned allocations = 1;
        double swapMicroseconds = 0.0;
        result = runContinuousSwap(result.name,
            buildDelayPlan({10.0078125, 0.0, 1.0}, frames),
            buildDelayPlan({kMaxFractionalMs, 0.0, 1.0}, frames), swapFrame,
            afterSwap, allocations, swapMicroseconds);
        result.allocations = allocations;
        cases.push_back(result);

        // A feedback tap at the maximum time reads two history points inside
        // the wrapped ring; the piecewise model proves the hand-over.
        Segment first{10.0078125, 0.3, 0.5};
        Segment second{kMaxFractionalMs, 0.3, 0.5};
        const std::vector<float> input = delayInput(frames);
        const std::vector<float> model = modelPiecewise(input, first, swapFrame, second, kExpectedCapacity);
        ScheduleHarness swapped;
        std::vector<float> observed;
        unsigned swapAllocations = 1;
        bool ok = swapped.open(buildDelayPlan(first, frames))
            && swapped.renderSchedule(std::vector<int>(static_cast<size_t>(swapFrame / 128), 128))
            && swapped.swapTo(buildDelayPlan(second, frames))
            && swapped.render(128);
        swapAllocations = swapped.allocations();
        if (ok) {
            const size_t offset = static_cast<size_t>(swapFrame);
            observed.assign(swapped.samples.begin() + static_cast<std::ptrdiff_t>(offset), swapped.samples.end());
        }
        CaseResult boundaryFeedback;
        boundaryFeedback.name = "ring-boundary-feedback-piecewise";
        boundaryFeedback.maxDifference = ok ? maxDifference(observed, 0, model, static_cast<size_t>(swapFrame), 128) : 1.0e9;
        boundaryFeedback.peakAfterSwap = ok ? peakOf(observed, 0, 128) : 0.0;
        boundaryFeedback.allocations = swapAllocations;
        boundaryFeedback.passed = ok && boundaryFeedback.maxDifference == 0.0
            && boundaryFeedback.peakAfterSwap > 0.0 && swapAllocations == 0;
        cases.push_back(boundaryFeedback);
    }

    // 5. Feedback: the ring content depends on the old parameters, so the
    //    piecewise model - old parameters until the swap, new parameters after -
    //    is the reference. Check the model against the SUT both before and after
    //    the swap (from frame 384, where the engine fade has reached 1.0).
    {
        struct FeedbackCase {
            const char* name;
            Segment from;
            Segment to;
        };
        const FeedbackCase feedbackCases[] = {
            {"feedback-lengthen", {10.0078125, 0.3, 0.5}, {40.0078125, 0.3, 0.5}},
            {"feedback-shorten", {40.0078125, 0.3, 0.5}, {10.0078125, 0.3, 0.5}},
            {"feedback-fractional", {13.328125, 0.6, 1.0}, {21.7578125, 0.2, 0.5}},
        };
        const std::vector<float> input = delayInput(24000);
        for (const FeedbackCase& item : feedbackCases) {
            CaseResult result;
            result.name = item.name;
            ScheduleHarness swapped;
            bool ok = swapped.open(buildDelayPlan(item.from, 24000))
                && swapped.renderSchedule(std::vector<int>(16, 128));
            const auto swapStart = std::chrono::steady_clock::now();
            ok = ok && swapped.swapTo(buildDelayPlan(item.to, 24000));
            const auto swapEnd = std::chrono::steady_clock::now();
            result.swapMicroseconds = std::chrono::duration<double, std::micro>(swapEnd - swapStart).count();
            ok = ok && swapped.render(128);
            result.allocations = swapped.allocations();
            const std::vector<float> model = modelPiecewise(input, item.from, kSwapFrame, item.to, kExpectedCapacity);
            if (ok) {
                const size_t beforeOffset = 384;
                const size_t beforeCount = static_cast<size_t>(kSwapFrame) - beforeOffset;
                const double beforeDifference = maxDifference(swapped.samples, beforeOffset, model, beforeOffset, beforeCount);
                const double afterDifference = maxDifference(swapped.samples, static_cast<size_t>(kSwapFrame),
                    model, static_cast<size_t>(kSwapFrame), 128);
                result.maxDifference = std::max(beforeDifference, afterDifference);
                result.peakAfterSwap = peakOf(swapped.samples, static_cast<size_t>(kSwapFrame), 128);
            }
            result.passed = ok && result.maxDifference == 0.0
                && result.peakAfterSwap > 0.0 && result.allocations == 0;
            cases.push_back(result);
        }
    }

    // 6. Instance isolation: swapping one engine must not touch another.
    {
        CaseResult result;
        result.name = "instance-isolation";
        const std::string planA = buildDelayPlan({10.0078125, 0.0, 1.0}, 24000);
        const std::string planB = buildDelayPlan({40.0078125, 0.0, 1.0}, 24000);
        ScheduleHarness changed, untouched, controlA, controlB;
        bool ok = changed.open(planA) && untouched.open(planA)
            && controlA.open(planA) && controlB.open(planB);
        ok = ok && changed.renderSchedule(std::vector<int>(16, 128))
            && untouched.renderSchedule(std::vector<int>(16, 128))
            && controlA.renderSchedule(std::vector<int>(17, 128))
            && controlB.renderSchedule(std::vector<int>(17, 128));
        const auto swapStart = std::chrono::steady_clock::now();
        ok = ok && changed.swapTo(planB);
        const auto swapEnd = std::chrono::steady_clock::now();
        result.swapMicroseconds = std::chrono::duration<double, std::micro>(swapEnd - swapStart).count();
        ok = ok && changed.render(128) && untouched.render(128);
        const size_t before = static_cast<size_t>(16 * 128);
        const double changedDiff = ok ? maxDifference(changed.samples, before, controlB.samples, before, 128) : 1.0e9;
        const double isolatedDiff = ok ? maxDifference(untouched.samples, before, controlA.samples, before, 128) : 1.0e9;
        result.maxDifference = std::max(changedDiff, isolatedDiff);
        result.allocations = changed.allocations() + untouched.allocations();
        result.passed = ok && changedDiff == 0.0 && isolatedDiff == 0.0
            && result.allocations == 0
            && changed.planFrames() == 24000.0 && untouched.planFrames() == 24000.0;
        cases.push_back(result);
    }

    // 7. The module's upper bound is enforced: the ring capacity exists only for
    //    the declared range, so a longer plan must be rejected instead of
    //    silently clamped.
    {
        ScheduleHarness tooLong;
        const std::string overMaxPlan = buildDelayPlan({1000.5, 0.0, 1.0}, 24000);
        const bool rejected = !tooLong.open(overMaxPlan);
        CaseResult result;
        result.name = "above-module-maximum-rejected";
        result.allocations = 0;
        result.passed = rejected && tooLong.handle == nullptr
            && std::string(ane_engine_last_error()).find("INVALID_GRAPH") == 0;
        cases.push_back(result);
    }

    bool passed = true;
    double maxSwapMicroseconds = 0.0;
    double ringBytes = static_cast<double>(kExpectedCapacity) * sizeof(float);
    std::vector<std::string> jsonCases;
    for (const CaseResult& item : cases) {
        passed = passed && item.passed;
        maxSwapMicroseconds = std::max(maxSwapMicroseconds, item.swapMicroseconds);
        jsonCases.push_back(jsonObject({
            stringField("case", item.name),
            boolField("passed", item.passed),
            numField("maxAbsDifference", item.maxDifference),
            numField("peakAfterSwap", item.peakAfterSwap),
            numField("swapMicroseconds", item.swapMicroseconds),
            numField("renderAllocations", static_cast<double>(item.allocations)),
        }));
    }
    expect(passed, "delay history survives a compatible swap (same/lengthen/shorten, ring, feedback, isolation)");

    return jsonObject({
        boolField("passed", passed),
        stringField("harness", "tone -> gain -> anae.delay, 48 kHz, 128-frame blocks, swap at frame 2048"),
        numField("ringCapacityFrames", static_cast<double>(kExpectedCapacity)),
        numField("ringBytesPerChannel", ringBytes),
        numField("ringBytesMonoInstance", ringBytes),
        numField("ringBytesStereoInstance", ringBytes * 2.0),
        numField("maxSwapMicroseconds", maxSwapMicroseconds),
        field("cases", jsonArray(jsonCases)),
    });
}

std::string checkSwapDuration(const std::string& planDir) {
    const int rate = 48000;

    // A tiny host wrapper: renders an exact number of frames through the C ABI,
    // records the output, and exposes the published duration / stats.
    struct Harness {
        void* handle = nullptr;
        int blockFrames = 128;
        int channels = 1;
        long long rendered = 0;
        std::vector<float> samples;
        double stats[6] = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};

        bool open(const std::string& json) {
            handle = ane_engine_create(json.c_str(), json.size());
            if (handle == nullptr) return false;
            double info[4] = {0.0, 0.0, 0.0, 0.0};
            ane_engine_plan_info(handle, info, 4);
            blockFrames = static_cast<int>(info[1]);
            channels = static_cast<int>(info[2]);
            samples.clear();
            rendered = 0;
            return true;
        }
        double planFrames() const {
            double info[4] = {0.0, 0.0, 0.0, 0.0};
            ane_engine_plan_info(handle, info, 4);
            return info[3];
        }
        bool renderFrames(long long count) {
            const long long start = rendered;
            samples.resize(samples.size() + static_cast<size_t>(count) * static_cast<size_t>(channels), 0.0f);
            long long done = 0;
            while (done < count) {
                const int chunk = static_cast<int>(std::min<long long>(blockFrames, count - done));
                float* target = samples.data() + static_cast<size_t>(start + done) * static_cast<size_t>(channels);
                if (ane_engine_render(handle, target, chunk) != 0) return false;
                done += chunk;
                rendered += chunk;
            }
            return true;
        }
        int swap(const std::string& json) { return ane_engine_swap(handle, json.c_str(), json.size()); }
        unsigned allocations() const { return ane_engine_render_allocations(handle); }
        void readStats() { if (handle != nullptr) ane_engine_stats(handle, stats, 6); }
        ~Harness() { if (handle != nullptr) ane_engine_destroy(handle); }
    };

    auto peakBetween = [](const std::vector<float>& samples, size_t begin, size_t end) {
        double peak = 0.0;
        for (size_t index = begin; index < end && index < samples.size(); ++index)
            peak = std::max(peak, std::fabs(static_cast<double>(samples[index])));
        return peak;
    };
    auto sliceMaxAbsDifference = [](const std::vector<float>& left, size_t leftBegin, size_t leftEnd,
        const std::vector<float>& right, size_t rightBegin) {
        if (leftEnd > left.size()) return 1.0e9;
        const size_t count = leftEnd - leftBegin;
        if (rightBegin + count > right.size()) return 1.0e9;
        double maximum = 0.0;
        for (size_t index = 0; index < count; ++index) {
            maximum = std::max(maximum, std::fabs(static_cast<double>(left[leftBegin + index])
                - static_cast<double>(right[rightBegin + index])));
        }
        return maximum;
    };
    auto buildTone = [](long long frames, double level) {
        PlanBuild plan;
        plan.frames = frames;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("gain", "anae.gain", "0.1.0", {{"gain", level}});
        plan.addConnection("osc", "audioOut", "gain", "audioIn");
        plan.outputNode = "gain";
        return plan.toJson();
    };

    const std::string tone512 = buildTone(512, 0.45);
    const std::string tone500 = buildTone(500, 0.45);
    const std::string tone640 = buildTone(640, 0.45);
    const std::string tone768 = buildTone(768, 0.45);
    const std::string tone1024 = buildTone(1024, 0.45);
    const std::string tone2048 = buildTone(2048, 0.45);
    const std::string tone512Half = buildTone(512, 0.225);
    std::ofstream(planDir + "/swap-duration-long-from.json", std::ios::binary) << tone512;
    std::ofstream(planDir + "/swap-duration-long-to.json", std::ios::binary) << tone1024;
    std::ofstream(planDir + "/swap-duration-short-from.json", std::ios::binary) << tone1024;
    std::ofstream(planDir + "/swap-duration-short-to.json", std::ios::binary) << tone512;

    const RenderOutcome continuous512 = renderPlan(tone512);
    const RenderOutcome continuous1024 = renderPlan(tone1024);
    const RenderOutcome continuous2048 = renderPlan(tone2048);
    const RenderOutcome continuous500 = renderPlan(tone500);
    expect(continuous512.ok && continuous1024.ok && continuous2048.ok && continuous500.ok,
        "swap duration references render");

    std::vector<std::string> cases;

    // 1. Lengthen 512 -> 1024 at frame 64 (the independent probe's boundary).
    //    The published duration changes when swap returns; the tone continues to
    //    the new end, fades over the last 8 ms and is silent past 1024. The
    //    output equals a continuous render of the 1024 plan.
    Harness lengthen;
    bool lengthenOk = lengthen.open(tone512) && lengthen.renderFrames(64);
    const double lengthenBefore = lengthenOk ? lengthen.planFrames() : -1.0;
    lengthenOk = lengthenOk && lengthen.swap(tone1024) == 0;
    const double lengthenVisible = lengthenOk ? lengthen.planFrames() : -1.0;
    lengthenOk = lengthenOk && lengthen.renderFrames(1024 - 64);
    const double lengthenWindowPeak = lengthenOk ? peakBetween(lengthen.samples, 512, 576) : -1.0;
    lengthenOk = lengthenOk && lengthen.renderFrames(64);
    const double lengthenPastEndPeak = lengthenOk ? peakBetween(lengthen.samples, 1024, 1088) : -1.0;
    const double lengthenLastSample = lengthenOk
        ? std::fabs(static_cast<double>(lengthen.samples[1023])) : -1.0;
    const double lengthenDiff = (lengthenOk && continuous1024.ok)
        ? sliceMaxAbsDifference(lengthen.samples, 0, 1024, continuous1024.samples, 0) : 1.0e9;
    lengthen.readStats();
    lengthenOk = lengthenOk && lengthenBefore == 512.0 && lengthenVisible == 1024.0
        && lengthen.planFrames() == 1024.0 && lengthenWindowPeak > 0.4
        && lengthenPastEndPeak == 0.0 && lengthenLastSample < 0.002
        && lengthenDiff == 0.0 && lengthen.allocations() == 0 && lengthen.stats[5] == 1.0;
    expect(lengthenOk, "swap duration: lengthening continues to the new end then goes silent");
    cases.push_back(jsonObject({
        stringField("case", "lengthen"),
        boolField("passed", lengthenOk),
        numField("reportedFramesBeforeSwap", lengthenBefore),
        numField("reportedFramesAfterSwap", lengthenVisible),
        numField("reportedFramesAfterRendering", lengthen.planFrames()),
        numField("windowPeak512To576", lengthenWindowPeak),
        numField("windowPeak1024To1088", lengthenPastEndPeak),
        numField("lastFrameAbs", lengthenLastSample),
        numField("maxAbsDifferenceVsContinuousRender", lengthenDiff),
        numField("renderAllocations", lengthen.allocations()),
        numField("swapsPublished", lengthen.stats[5]),
    }));

    // 2. Shorten 1024 -> 512 at frame 64 (the probe's other direction). Frames
    //    64..512 match a continuous render of the 512 plan and fade out by 512;
    //    everything from 512 on is silence.
    Harness shorten;
    bool shortenOk = shorten.open(tone1024) && shorten.renderFrames(64);
    shortenOk = shortenOk && shorten.swap(tone512) == 0;
    const double shortenVisible = shortenOk ? shorten.planFrames() : -1.0;
    shortenOk = shortenOk && shorten.renderFrames(512);
    const double shortenSoundingPeak = shortenOk ? peakBetween(shorten.samples, 64, 512) : -1.0;
    const double shortenSilentPeak = shortenOk ? peakBetween(shorten.samples, 512, 576) : -1.0;
    const double shortenDiff = (shortenOk && continuous512.ok)
        ? sliceMaxAbsDifference(shorten.samples, 0, 512, continuous512.samples, 0) : 1.0e9;
    shorten.readStats();
    shortenOk = shortenOk && shortenVisible == 512.0 && shorten.planFrames() == 512.0
        && shortenSoundingPeak > 0.25 && shortenSilentPeak == 0.0 && shortenDiff == 0.0
        && shorten.allocations() == 0 && shorten.stats[5] == 1.0;
    expect(shortenOk, "swap duration: shortening fades out at the new end");
    cases.push_back(jsonObject({
        stringField("case", "shorten"),
        boolField("passed", shortenOk),
        numField("reportedFramesAfterSwap", shortenVisible),
        numField("reportedFramesAfterRendering", shorten.planFrames()),
        numField("windowPeak64To512", shortenSoundingPeak),
        numField("windowPeak512To576", shortenSilentPeak),
        numField("maxAbsDifferenceVsContinuousRender", shortenDiff),
        numField("renderAllocations", shorten.allocations()),
        numField("swapsPublished", shorten.stats[5]),
    }));

    // 3. Shorten behind the playback position: at frame 600 the new 512-frame
    //    plan has already ended, so the very next block is silence immediately.
    Harness passed;
    bool passedOk = passed.open(tone1024) && passed.renderFrames(600);
    const double passedSoundingPeak = passedOk ? peakBetween(passed.samples, 512, 600) : -1.0;
    passedOk = passedOk && passed.swap(tone512) == 0;
    const double passedVisible = passedOk ? passed.planFrames() : -1.0;
    passedOk = passedOk && passed.renderFrames(64);
    const double passedSilentPeak = passedOk ? peakBetween(passed.samples, 600, 664) : -1.0;
    passed.readStats();
    passedOk = passedOk && passedSoundingPeak > 0.4 && passedVisible == 512.0
        && passed.planFrames() == 512.0 && passedSilentPeak == 0.0
        && passed.allocations() == 0 && passed.stats[5] == 1.0;
    expect(passedOk, "swap duration: shortening behind the position silences immediately");
    cases.push_back(jsonObject({
        stringField("case", "shortenBehindPosition"),
        boolField("passed", passedOk),
        numField("playbackPositionAtSwap", 600),
        numField("reportedFramesAfterSwap", passedVisible),
        numField("windowPeak512To600OldPlan", passedSoundingPeak),
        numField("windowPeak600To664AfterSwap", passedSilentPeak),
        numField("renderAllocations", passed.allocations()),
        numField("swapsPublished", passed.stats[5]),
    }));

    // 4. A block that crosses the new end: swap 512 -> 500 at frame 384, then
    //    request the full 128-frame block 384..512. The 116 frames before 500
    //    are the shortened tail (matching a continuous 500-frame render) and the
    //    rest of the block plus the next one are silence. Also covers the last
    //    block being shorter than blockFrames (500 = 3*128 + 116).
    Harness crossing;
    bool crossingOk = crossing.open(tone512) && crossing.renderFrames(384);
    crossingOk = crossingOk && crossing.swap(tone500) == 0;
    const double crossingVisible = crossingOk ? crossing.planFrames() : -1.0;
    crossingOk = crossingOk && crossing.renderFrames(128);
    const double crossingSoundingPeak = crossingOk ? peakBetween(crossing.samples, 384, 500) : -1.0;
    const double crossingSilentPeak = crossingOk ? peakBetween(crossing.samples, 500, 512) : -1.0;
    const double crossingDiff = (crossingOk && continuous500.ok)
        ? sliceMaxAbsDifference(crossing.samples, 384, 500, continuous500.samples, 384) : 1.0e9;
    crossingOk = crossingOk && crossing.renderFrames(64);
    const double crossingPastEndPeak = crossingOk ? peakBetween(crossing.samples, 512, 576) : -1.0;
    crossing.readStats();
    crossingOk = crossingOk && crossingVisible == 500.0 && crossing.planFrames() == 500.0
        && crossingSoundingPeak > 0.1 && crossingSilentPeak == 0.0 && crossingDiff == 0.0
        && crossingPastEndPeak == 0.0 && crossing.allocations() == 0 && crossing.stats[5] == 1.0;
    expect(crossingOk, "swap duration: a block crossing the new end renders the tail then silence");
    cases.push_back(jsonObject({
        stringField("case", "blockCrossesNewEnd"),
        boolField("passed", crossingOk),
        numField("swapFrame", 384),
        numField("newPlanFrames", 500),
        numField("reportedFramesAfterSwap", crossingVisible),
        numField("windowPeak384To500", crossingSoundingPeak),
        numField("windowPeak500To512", crossingSilentPeak),
        numField("windowPeak512To576", crossingPastEndPeak),
        numField("maxAbsDifferenceVsContinuousRender", crossingDiff),
        numField("renderAllocations", crossing.allocations()),
        numField("swapsPublished", crossing.stats[5]),
    }));

    // 5. Consecutive swaps: 512 -> 768 at 64, -> 640 at 320, -> 1024 at 576.
    //    Each published duration is visible when its swap returns, and the
    //    output follows the analytic envelope of the duration active per frame.
    Harness multi;
    bool multiOk = multi.open(tone512) && multi.renderFrames(64);
    multiOk = multiOk && multi.swap(tone768) == 0;
    const double multiVisible1 = multiOk ? multi.planFrames() : -1.0;
    multiOk = multiOk && multi.renderFrames(256);
    multiOk = multiOk && multi.swap(tone640) == 0;
    const double multiVisible2 = multiOk ? multi.planFrames() : -1.0;
    multiOk = multiOk && multi.renderFrames(256);
    multiOk = multiOk && multi.swap(tone1024) == 0;
    const double multiVisible3 = multiOk ? multi.planFrames() : -1.0;
    multiOk = multiOk && multi.renderFrames(448) && multi.renderFrames(64);
    double multiMaxError = 1.0e9;
    if (multiOk) {
        multiMaxError = 0.0;
        for (long long frame = 0; frame < 1088; ++frame) {
            const long long total = frame < 64 ? 512 : frame < 320 ? 768 : frame < 576 ? 640 : 1024;
            const double expected = fadeGain(frame, total, rate) * 0.45 * sineAt(frame, 330.0, rate);
            multiMaxError = std::max(multiMaxError, std::fabs(
                static_cast<double>(multi.samples[static_cast<size_t>(frame)]) - expected));
        }
    }
    multi.readStats();
    multiOk = multiOk && multiVisible1 == 768.0 && multiVisible2 == 640.0 && multiVisible3 == 1024.0
        && multi.planFrames() == 1024.0 && multiMaxError < 2.0e-6
        && multi.allocations() == 0 && multi.stats[5] == 3.0;
    expect(multiOk, "swap duration: consecutive swaps apply each length at the current position");
    cases.push_back(jsonObject({
        stringField("case", "consecutiveSwaps"),
        boolField("passed", multiOk),
        numField("reportedFramesAfterFirstSwap", multiVisible1),
        numField("reportedFramesAfterSecondSwap", multiVisible2),
        numField("reportedFramesAfterThirdSwap", multiVisible3),
        numField("maxAbsErrorVsPiecewiseAnalytic", multiMaxError),
        numField("renderAllocations", multi.allocations()),
        numField("swapsPublished", multi.stats[5]),
    }));

    // 6. Rejected swaps keep the plan and the old duration: invalid JSON returns
    //    -2, a valid plan that changes blockFrames returns -3, the reported
    //    frames stay 1024 and the remaining audio is byte-identical to a
    //    continuous render with no swap attempted.
    Harness failed;
    bool failedOk = failed.open(tone1024) && failed.renderFrames(64);
    const double failedBefore = failedOk ? failed.planFrames() : -1.0;
    const int badJsonStatus = failedOk ? failed.swap(std::string("{\"schemaVersion\":\"anae-native-plan/1\"")) : -999;
    const std::string badJsonMessage = ane_engine_last_error();
    const double failedAfterBadJson = failedOk ? failed.planFrames() : -1.0;
    PlanBuild geometry;
    geometry.frames = 1024;
    geometry.blockFrames = 64;
    geometry.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 330.0}});
    geometry.addNode("gain", "anae.gain", "0.1.0", {{"gain", 0.45}});
    geometry.addConnection("osc", "audioOut", "gain", "audioIn");
    geometry.outputNode = "gain";
    const std::string geometryJson = geometry.toJson();
    const int badGeometryStatus = failedOk ? failed.swap(geometryJson) : -999;
    const std::string badGeometryMessage = ane_engine_last_error();
    const double failedAfterBadGeometry = failedOk ? failed.planFrames() : -1.0;
    failedOk = failedOk && failed.renderFrames(960);
    const double failedDiff = (failedOk && continuous1024.ok)
        ? maxAbsDifference(failed.samples, continuous1024.samples) : 1.0e9;
    failed.readStats();
    failedOk = failedOk && failedBefore == 1024.0
        && badJsonStatus == -2 && badJsonMessage.rfind("INVALID_SCHEMA", 0) == 0
        && badGeometryStatus == -3 && badGeometryMessage.rfind("INVALID_GRAPH", 0) == 0
        && failedAfterBadJson == 1024.0 && failedAfterBadGeometry == 1024.0
        && failedDiff == 0.0 && failed.allocations() == 0 && failed.stats[5] == 0.0;
    expect(failedOk, "swap duration: rejected swaps keep the plan and its duration");
    cases.push_back(jsonObject({
        stringField("case", "rejectedSwaps"),
        boolField("passed", failedOk),
        numField("reportedFramesBefore", failedBefore),
        numField("badJsonStatus", static_cast<double>(badJsonStatus)),
        stringField("badJsonError", badJsonMessage),
        numField("badGeometryStatus", static_cast<double>(badGeometryStatus)),
        stringField("badGeometryError", badGeometryMessage),
        numField("reportedFramesAfterRejections", failedAfterBadGeometry),
        numField("maxAbsDifferenceVsContinuousRender", failedDiff),
        numField("renderAllocations", failed.allocations()),
        numField("swapsPublished", failed.stats[5]),
    }));

    // 7. Identical-plan swap: reported duration and audio stay exactly those of
    //    one uninterrupted render.
    Harness identical;
    bool identicalOk = identical.open(tone512) && identical.renderFrames(64);
    identicalOk = identicalOk && identical.swap(tone512) == 0;
    const double identicalVisible = identicalOk ? identical.planFrames() : -1.0;
    identicalOk = identicalOk && identical.renderFrames(448);
    const double identicalDiff = (identicalOk && continuous512.ok)
        ? maxAbsDifference(identical.samples, continuous512.samples) : 1.0e9;
    identical.readStats();
    identicalOk = identicalOk && identicalVisible == 512.0 && identical.planFrames() == 512.0
        && identicalDiff == 0.0 && identical.allocations() == 0 && identical.stats[5] == 1.0;
    expect(identicalOk, "swap duration: identical-plan swap stays byte-identical and keeps the duration");
    cases.push_back(jsonObject({
        stringField("case", "identicalPlan"),
        boolField("passed", identicalOk),
        numField("reportedFramesAfterSwap", identicalVisible),
        numField("maxAbsDifferenceVsContinuousRender", identicalDiff),
        numField("renderAllocations", identical.allocations()),
        numField("swapsPublished", identical.stats[5]),
    }));

    // 8. Gain-only swap: duration and phase are unchanged, the new gain takes
    //    effect at the boundary, everything before the boundary is untouched.
    Harness gain;
    bool gainOk = gain.open(tone512) && gain.renderFrames(64);
    gainOk = gainOk && gain.swap(tone512Half) == 0;
    const double gainVisible = gainOk ? gain.planFrames() : -1.0;
    gainOk = gainOk && gain.renderFrames(448);
    double gainBeforeDiff = 1.0e9;
    double gainMaxErrorLsb = 1.0e9;
    if (gainOk && continuous512.ok) {
        gainBeforeDiff = sliceMaxAbsDifference(gain.samples, 0, 64, continuous512.samples, 0);
        gainMaxErrorLsb = 0.0;
        for (size_t index = 64; index < 512; ++index) {
            const double expected = static_cast<double>(continuous512.samples[index]) * 0.5;
            const double error = std::fabs(static_cast<double>(gain.samples[index]) - expected);
            gainMaxErrorLsb = std::max(gainMaxErrorLsb, error * 32768.0);
        }
    }
    gain.readStats();
    gainOk = gainOk && gainVisible == 512.0 && gain.planFrames() == 512.0
        && gainBeforeDiff == 0.0 && gainMaxErrorLsb <= 1.0
        && gain.allocations() == 0 && gain.stats[5] == 1.0;
    expect(gainOk, "swap duration: gain-only swap keeps phase and duration");
    cases.push_back(jsonObject({
        stringField("case", "gainOnly"),
        boolField("passed", gainOk),
        numField("reportedFramesAfterSwap", gainVisible),
        numField("maxAbsErrorBeforeBoundary", gainBeforeDiff),
        numField("maxAbsErrorAfterBoundaryLsb", gainMaxErrorLsb),
        numField("renderAllocations", gain.allocations()),
        numField("swapsPublished", gain.stats[5]),
    }));

    // 9. Two engines keep independent durations: A 512 -> 1024 and B 1024 ->
    //    2048, rendered interleaved; A goes silent at 1024 while B still sounds
    //    and ends at 2048.
    Harness instanceA;
    Harness instanceB;
    bool instancesOk = instanceA.open(tone512) && instanceB.open(tone1024)
        && instanceA.renderFrames(64) && instanceB.renderFrames(64);
    instancesOk = instancesOk && instanceA.swap(tone1024) == 0 && instanceB.swap(tone2048) == 0;
    const double instanceAFrames = instancesOk ? instanceA.planFrames() : -1.0;
    const double instanceBFrames = instancesOk ? instanceB.planFrames() : -1.0;
    instancesOk = instancesOk && instanceA.renderFrames(1984) && instanceB.renderFrames(1984);
    double instanceADiff = 1.0e9;
    double instanceBDiff = 1.0e9;
    double instanceASilentPeak = -1.0;
    double instanceBSoundingPeak = -1.0;
    if (instancesOk) {
        instanceADiff = continuous1024.ok
            ? sliceMaxAbsDifference(instanceA.samples, 0, 1024, continuous1024.samples, 0) : 1.0e9;
        instanceBDiff = continuous2048.ok
            ? maxAbsDifference(instanceB.samples, continuous2048.samples) : 1.0e9;
        instanceASilentPeak = peakBetween(instanceA.samples, 1024, 2048);
        instanceBSoundingPeak = peakBetween(instanceB.samples, 1024, 1664);
    }
    instanceA.readStats();
    instanceB.readStats();
    instancesOk = instancesOk && instanceAFrames == 1024.0 && instanceBFrames == 2048.0
        && instanceA.planFrames() == 1024.0 && instanceB.planFrames() == 2048.0
        && instanceADiff == 0.0 && instanceBDiff == 0.0
        && instanceASilentPeak == 0.0 && instanceBSoundingPeak > 0.4
        && instanceA.allocations() == 0 && instanceB.allocations() == 0;
    expect(instancesOk, "swap duration: two engines keep independent durations");
    cases.push_back(jsonObject({
        stringField("case", "twoInstances"),
        boolField("passed", instancesOk),
        numField("reportedFramesA", instanceAFrames),
        numField("reportedFramesB", instanceBFrames),
        numField("maxAbsDifferenceVsContinuousRenderA", instanceADiff),
        numField("maxAbsDifferenceVsContinuousRenderB", instanceBDiff),
        numField("windowPeakA1024To2048", instanceASilentPeak),
        numField("windowPeakB1024To1664", instanceBSoundingPeak),
        numField("renderAllocationsA", instanceA.allocations()),
        numField("renderAllocationsB", instanceB.allocations()),
    }));

    const bool ok = lengthenOk && shortenOk && passedOk && crossingOk && multiOk
        && failedOk && identicalOk && gainOk && instancesOk;
    return jsonObject({
        boolField("passed", ok),
        stringField("visiblePointAfterSwapReturns", jsonObject({
            numField("lengthenBeforeSwap", lengthenBefore),
            numField("lengthenAfterSwap", lengthenVisible),
            numField("shortenAfterSwap", shortenVisible),
            numField("shortenBehindPositionAfterSwap", passedVisible),
            numField("blockCrossesEndAfterSwap", crossingVisible),
            numField("rejectedSwapKeeps", failedBefore),
            numField("identicalPlanKeeps", identicalVisible),
            numField("gainOnlyKeeps", gainVisible),
            numField("twoInstancesA", instanceAFrames),
            numField("twoInstancesB", instanceBFrames),
        })),
        stringField("fadeRule",
            "8 ms fade-in from the render-window start and 8 ms tail fade ending at the "
            "published plan's frames, evaluated per output sample against the engine-global "
            "playback position: lengthening cancels an in-progress tail fade, shortening "
            "starts the new tail immediately, and a position at/after the end renders silence."),
        field("cases", jsonArray(cases)),
    });
}

std::string buildPerformancePlan() {
    PlanBuild plan;
    plan.frames = 48000;
    plan.channels = 1;
    for (int layer = 0; layer < 3; ++layer) {
        const std::string mixer = "mix" + std::to_string(layer);
        plan.addNode(mixer.c_str(), "anae.mixer", "0.1.0", {{"inputs", 8.0}});
        for (int voice = 0; voice < 8; ++voice) {
            const std::string osc = "osc" + std::to_string(layer) + "_" + std::to_string(voice);
            const std::string gain = "gain" + std::to_string(layer) + "_" + std::to_string(voice);
            const double frequency = 100.0 + layer * 150.0 + voice * 37.0;
            plan.addNode(osc.c_str(), "anae.sine", "0.1.0", {{"frequency", frequency}});
            plan.addNode(gain.c_str(), "anae.gain", "0.1.0", {{"gain", 0.2}});
            plan.addConnection(osc, "audioOut", gain, "audioIn");
            plan.addConnection(gain, "audioOut", mixer, ("in" + std::to_string(voice + 1)).c_str());
        }
    }
    plan.addNode("mixAB", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    plan.addConnection("mix0", "audioOut", "mixAB", "in1");
    plan.addConnection("mix1", "audioOut", "mixAB", "in2");
    plan.addNode("mixABC", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    plan.addConnection("mixAB", "audioOut", "mixABC", "in1");
    plan.addConnection("mix2", "audioOut", "mixABC", "in2");
    plan.addNode("lowpass", "anae.lowpass", "0.1.0", {{"frequency", 4000.0}, {"resonance", 0.0}});
    plan.addNode("highpass", "anae.highpass", "0.1.0", {{"frequency", 200.0}, {"resonance", 0.0}});
    plan.addNode("bandpass", "anae.bandpass", "0.1.0", {{"frequency", 1000.0}, {"q", 1.0}});
    plan.addNode("notch", "anae.notch", "0.1.0", {{"frequency", 600.0}, {"q", 2.0}});
    plan.addNode("eq", "anae.parametric-eq", "0.1.0", {{"frequency", 2000.0}, {"q", 1.0}, {"gain", 3.0}});
    plan.addNode("delay", "anae.delay", "0.1.0", {{"timeMs", 60.0}, {"feedback", 0.3}, {"wet", 0.25}});
    plan.addNode("saturation", "anae.saturation", "0.1.0", {{"drive", 2.0}});
    plan.addNode("distortion", "anae.distortion", "0.1.0", {{"drive", 1.5}});
    plan.addNode("final", "anae.gain", "0.1.0", {{"gain", 0.5}});
    plan.addConnection("mixABC", "audioOut", "lowpass", "audioIn");
    plan.addConnection("lowpass", "audioOut", "highpass", "audioIn");
    plan.addConnection("highpass", "audioOut", "bandpass", "audioIn");
    plan.addConnection("bandpass", "audioOut", "notch", "audioIn");
    plan.addConnection("notch", "audioOut", "eq", "audioIn");
    plan.addConnection("eq", "audioOut", "delay", "audioIn");
    plan.addConnection("delay", "audioOut", "saturation", "audioIn");
    plan.addConnection("saturation", "audioOut", "distortion", "audioIn");
    plan.addConnection("distortion", "audioOut", "final", "audioIn");
    plan.outputNode = "final";
    return plan.toJson();
}

std::string checkPerformance(const std::string& planDir) {
    const std::string json = buildPerformancePlan();
    std::ofstream(planDir + "/performance.json", std::ios::binary) << json;
    std::vector<std::string> runs;
    bool allOk = true;
    double worstBlockUs = 0.0;
    long long totalOverBudget = 0;
    for (int run = 0; run < 3; ++run) {
        void* engine = ane_engine_create(json.c_str(), json.size());
        if (engine == nullptr) {
            allOk = false;
            runs.push_back(jsonObject({boolField("passed", false), stringField("error", ane_engine_last_error())}));
            break;
        }
        double info[4] = {0.0, 0.0, 0.0, 0.0};
        ane_engine_plan_info(engine, info, 4);
        const int blockFrames = static_cast<int>(info[1]);
        const int channels = static_cast<int>(info[2]);
        const long long frames = static_cast<long long>(info[3]);
        std::vector<float> buffer(static_cast<size_t>(blockFrames) * static_cast<size_t>(channels), 0.0f);
        long long rendered = 0;
        long long blocks = 0;
        const auto startTime = std::chrono::steady_clock::now();
        bool renderOk = true;
        while (rendered < frames) {
            const int count = static_cast<int>(std::min<long long>(blockFrames, frames - rendered));
            if (ane_engine_render(engine, buffer.data(), count) != 0) { renderOk = false; break; }
            rendered += count;
            ++blocks;
        }
        const double totalUs = std::chrono::duration<double, std::micro>(
            std::chrono::steady_clock::now() - startTime).count();
        double stats[6] = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
        ane_engine_stats(engine, stats, 6);
        const unsigned allocations = ane_engine_render_allocations(engine);
        ane_engine_destroy(engine);
        const double meanUs = blocks > 0 ? totalUs / static_cast<double>(blocks) : 0.0;
        const bool passed = renderOk && allocations == 0;
        allOk = allOk && passed;
        worstBlockUs = std::max(worstBlockUs, stats[3]);
        totalOverBudget += static_cast<long long>(stats[4]);
        runs.push_back(jsonObject({
            boolField("passed", passed),
            numField("blocks", static_cast<double>(blocks)),
            numField("frames", static_cast<double>(frames)),
            numField("maxBlockUs", stats[3]),
            numField("meanBlockUs", meanUs),
            numField("totalUs", totalUs),
            numField("overBudget", stats[4]),
            numField("nodes", stats[0]),
            numField("connections", stats[1]),
            numField("renderAllocations", allocations),
        }));
    }
    const double budgetUs = 128.0 * 1.0e6 / 48000.0;
    expect(allOk, "performance graph renders within the contract (no render allocation)");
    return jsonObject({
        boolField("passed", allOk),
        numField("graphNodes", 62.0),
        numField("budgetUs", budgetUs),
        numField("worstMaxBlockUs", worstBlockUs),
        numField("totalOverBudget", static_cast<double>(totalOverBudget)),
        field("runs", jsonArray(runs)),
    });
}

// ---------------------------------------------------------------------------
// Noise: same seeded algorithm as the Web Audio renderer, checked bit-for-bit.
// ---------------------------------------------------------------------------

struct RefRandom {
    uint32_t state = 0;
    explicit RefRandom(uint32_t seed) : state(seed) {}
    double next() {
        // Math.imul semantics: unsigned modulo-2^32 multiply (well defined).
        state += 0x6D2B79F5u;
        uint32_t value = state;
        value = (value ^ (value >> 15)) * (value | 1u);
        const uint32_t mixed = (value ^ (value >> 7)) * (value | 61u);
        value ^= value + mixed;
        return static_cast<double>(value ^ (value >> 14)) / 4294967296.0;
    }
};

unsigned refFnv(const std::string& text) {
    unsigned hash = 2166136261u;
    for (char c : text) {
        hash ^= static_cast<unsigned char>(c);
        hash *= 16777619u;
    }
    return hash;
}

// Independent copy of the reference algorithm (renderer-webaudio/src/index.ts
// buildSignal() noise branch). Used only to verify the engine's output.
std::vector<float> referenceNoise(int color, unsigned seed, const std::string& nodeId,
    long long frames, int sampleRate, double burstSeconds) {
    const std::string colorKey = color == 1 ? "pink" : "white";
    const std::string seedText = std::to_string(seed) + ":" + nodeId + ":" + colorKey;
    RefRandom random(refFnv(seedText));
    const double durationSeconds = static_cast<double>(frames) / static_cast<double>(sampleRate);
    double lengthSeconds = durationSeconds;
    long long burstFrames = 0;
    if (color == 2) {
        lengthSeconds = std::min(durationSeconds, burstSeconds);
        burstFrames = std::max<long long>(1, static_cast<long long>(std::ceil(burstSeconds * sampleRate)));
    }
    const long long length = std::max<long long>(1, static_cast<long long>(std::ceil(lengthSeconds * sampleRate)));
    std::vector<float> samples(static_cast<size_t>(frames), 0.0f);
    double b0 = 0.0, b1 = 0.0, b2 = 0.0, b3 = 0.0, b4 = 0.0, b5 = 0.0, b6 = 0.0;
    for (long long index = 0; index < length && index < frames; ++index) {
        const double white = random.next() * 2.0 - 1.0;
        double value = 0.0;
        if (color == 0) {
            value = white * 0.25;
        } else if (color == 1) {
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            value = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
            b6 = white * 0.115926;
        } else {
            const double denominator = static_cast<double>(burstFrames > 1 ? burstFrames - 1 : 1);
            const double envelope = 1.0 - static_cast<double>(index) / denominator;
            value = white * 0.7 * envelope * envelope;
        }
        samples[static_cast<size_t>(index)] = static_cast<float>(value);
    }
    return samples;
}

std::string checkNoise(const std::string& planDir) {
    struct Case { const char* name; const char* moduleId; int color; double burstSeconds; };
    static const Case cases[] = {
        {"white-noise", "anae.white-noise", 0, 0.0},
        {"pink-noise", "anae.pink-noise", 1, 0.0},
        {"noise-burst", "anae.noise-burst", 2, 0.03},
    };
    std::vector<std::string> results;
    bool ok = true;
    for (const Case& item : cases) {
        PlanBuild plan;
        plan.frames = 9600;
        if (item.color == 2) {
            plan.addNode("n", item.moduleId, "0.1.0", {{"duration", item.burstSeconds}});
        } else {
            plan.addNode("n", item.moduleId, "0.1.0");
        }
        plan.outputNode = "n";
        const std::string json = plan.toJson();
        std::ofstream(planDir + "/noise-" + item.name + ".json", std::ios::binary) << json;
        const RenderOutcome outcome = renderPlan(json);
        const std::vector<float> expected = referenceNoise(item.color, 42, "n", outcome.frames > 0 ? outcome.frames : 9600,
            outcome.sampleRate > 0 ? outcome.sampleRate : 48000, item.burstSeconds);
        double maxError = 1.0e9;
        long long differentSamples = -1;
        if (outcome.ok) {
            maxError = 0.0;
            differentSamples = 0;
            for (long long frame = 0; frame < outcome.frames; ++frame) {
                const double gain = fadeGain(frame, outcome.frames, outcome.sampleRate);
                const float low = expected[static_cast<size_t>(frame)] * static_cast<float>(gain);
                if (outcome.samples[static_cast<size_t>(frame)] != low) {
                    ++differentSamples;
                    maxError = std::max(maxError, std::fabs(
                        static_cast<double>(outcome.samples[static_cast<size_t>(frame)]) - static_cast<double>(low)));
                }
            }
        }
        const bool caseOk = outcome.ok && differentSamples == 0 && outcome.allocations == 0;
        ok = ok && caseOk;
        results.push_back(jsonObject({
            stringField("name", item.name),
            boolField("passed", caseOk),
            numField("differentSamples", static_cast<double>(differentSamples)),
            numField("maxAbsError", maxError),
            numField("renderAllocations", outcome.allocations),
        }));
    }
    expect(ok, "noise modules are bit-identical to the Web Audio reference algorithm");
    return jsonObject({boolField("passed", ok), field("cases", jsonArray(results))});
}

// ---------------------------------------------------------------------------
// Module smoke test: every implemented audio module in one graph.
// ---------------------------------------------------------------------------

std::string checkModuleSmoke(const std::string& planDir) {
    PlanBuild plan;
    plan.frames = 12000;
    plan.channels = 2;
    plan.addNode("fm", "anae.fm", "0.1.0", {{"frequency", 220.0}, {"ratio", 2.0}, {"depth", 2.0}});
    plan.addNode("triangle", "anae.triangle", "0.1.0", {{"frequency", 330.0}});
    plan.addNode("square", "anae.square", "0.1.0", {{"frequency", 440.0}});
    plan.addNode("saw", "anae.sawtooth", "0.1.0", {{"frequency", 550.0}});
    plan.addNode("white", "anae.white-noise", "0.1.0");
    plan.addNode("pink", "anae.pink-noise", "0.1.0");
    plan.addNode("burst", "anae.noise-burst", "0.1.0", {{"duration", 0.03}});
    for (const char* id : {"fm", "triangle", "square", "saw", "white", "pink", "burst"}) {
        plan.addNode((std::string("gain-") + id).c_str(), "anae.gain", "0.1.0", {{"gain", 0.1}});
        plan.addConnection(id, "audioOut", (std::string("gain-") + id).c_str(), "audioIn");
    }
    plan.addNode("mix1", "anae.mixer", "0.1.0", {{"inputs", 4.0}});
    plan.addConnection("gain-fm", "audioOut", "mix1", "in1");
    plan.addConnection("gain-triangle", "audioOut", "mix1", "in2");
    plan.addConnection("gain-square", "audioOut", "mix1", "in3");
    plan.addConnection("gain-saw", "audioOut", "mix1", "in4");
    plan.addNode("mix2", "anae.mixer", "0.1.0", {{"inputs", 3.0}});
    plan.addConnection("gain-white", "audioOut", "mix2", "in1");
    plan.addConnection("gain-pink", "audioOut", "mix2", "in2");
    plan.addConnection("gain-burst", "audioOut", "mix2", "in3");
    plan.addNode("lowpass", "anae.lowpass", "0.1.0", {{"frequency", 4000.0}, {"resonance", 0.0}});
    plan.addNode("highpass", "anae.highpass", "0.1.0", {{"frequency", 200.0}, {"resonance", 0.0}});
    plan.addNode("bandpass", "anae.bandpass", "0.1.0", {{"frequency", 1000.0}, {"q", 1.0}});
    plan.addNode("notch", "anae.notch", "0.1.0", {{"frequency", 600.0}, {"q", 2.0}});
    plan.addNode("eq", "anae.parametric-eq", "0.1.0", {{"frequency", 2000.0}, {"q", 1.0}, {"gain", 3.0}});
    plan.addConnection("mix1", "audioOut", "lowpass", "audioIn");
    plan.addConnection("lowpass", "audioOut", "highpass", "audioIn");
    plan.addConnection("highpass", "audioOut", "bandpass", "audioIn");
    plan.addConnection("bandpass", "audioOut", "notch", "audioIn");
    plan.addConnection("notch", "audioOut", "eq", "audioIn");
    plan.addNode("sum", "anae.mixer", "0.1.0", {{"inputs", 2.0}});
    plan.addConnection("eq", "audioOut", "sum", "in1");
    plan.addConnection("mix2", "audioOut", "sum", "in2");
    plan.addNode("distortion", "anae.distortion", "0.1.0", {{"drive", 1.5}});
    plan.addNode("saturation", "anae.saturation", "0.1.0", {{"drive", 2.0}});
    plan.addNode("delay", "anae.delay", "0.1.0", {{"timeMs", 40.0}, {"feedback", 0.25}, {"wet", 0.3}});
    plan.addConnection("sum", "audioOut", "distortion", "audioIn");
    plan.addConnection("distortion", "audioOut", "saturation", "audioIn");
    plan.addConnection("saturation", "audioOut", "delay", "audioIn");
    plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.5}});
    plan.addConnection("delay", "audioOut", "level", "audioIn");
    plan.addNode("pan", "anae.pan", "0.1.0", {{"pan", 0.2}});
    plan.addConnection("level", "audioOut", "pan", "audioIn");
    plan.outputNode = "pan";
    const std::string json = plan.toJson();
    std::ofstream(planDir + "/module-smoke.json", std::ios::binary) << json;
    const RenderOutcome outcome = renderPlan(json);
    double peak = 0.0;
    double rms = 0.0;
    double leftRightDifference = 0.0;
    bool finite = true;
    if (outcome.ok) {
        size_t count = 0;
        for (size_t index = 0; index + 1 < outcome.samples.size(); index += 2) {
            const double left = outcome.samples[index];
            const double right = outcome.samples[index + 1];
            if (!std::isfinite(left) || !std::isfinite(right)) finite = false;
            peak = std::max(peak, std::max(std::fabs(left), std::fabs(right)));
            rms += left * left + right * right;
            leftRightDifference = std::max(leftRightDifference, std::fabs(left - right));
            count += 2;
        }
        rms = count > 0 ? std::sqrt(rms / static_cast<double>(count)) : 0.0;
    }
    const bool ok = outcome.ok && finite && peak > 0.01 && peak < 1.5 && rms > 0.005
        && leftRightDifference > 1.0e-4 && outcome.channels == 2 && outcome.allocations == 0;
    expect(ok, "every implemented module renders in one graph");
    return jsonObject({
        boolField("passed", ok),
        numField("peak", peak),
        numField("rms", rms),
        numField("maxLeftRightDifference", leftRightDifference),
        boolField("allFinite", finite),
        numField("channels", outcome.channels),
        numField("renderAllocations", outcome.allocations),
    });
}

// ---------------------------------------------------------------------------
// Invalid plans must fail loudly: out-of-range parameters of every module kind
// the engine implements, plus unknown module ids/versions. Never render silence.
// ---------------------------------------------------------------------------

std::string checkExplicitErrors(const std::string& planDir) {
    struct Case { const char* name; const char* moduleId; const char* version;
        std::initializer_list<std::pair<const char*, double>> parameters; const char* expectedCode; };
    static const Case cases[] = {
        {"reverb-bad-tail", "anae.reverb", "0.1.0", {{"tailSeconds", -1.0}, {"wet", 0.5}}, "INVALID_GRAPH"},
        {"reverb-bad-wet", "anae.reverb", "0.1.0", {{"tailSeconds", 0.5}, {"wet", 2.0}}, "INVALID_GRAPH"},
        {"modal-bad-frequency", "anae.modal-resonator", "0.1.0", {{"frequency", 10.0}, {"decay", 0.4}, {"gain", 1.0}}, "INVALID_GRAPH"},
        {"modal-bad-decay", "anae.modal-resonator", "0.1.0", {{"frequency", 440.0}, {"decay", 5.0}, {"gain", 1.0}}, "INVALID_GRAPH"},
        {"compressor-bad-ratio", "anae.compressor", "0.1.0", {{"threshold", -30.0}, {"ratio", 100.0}}, "INVALID_GRAPH"},
        {"limiter-bad-ceiling", "anae.limiter", "0.1.0", {{"ceiling", 6.0}}, "INVALID_GRAPH"},
        {"unknown-module", "anae.not-a-module", "0.1.0", {}, "UNKNOWN_MODULE"},
        {"unknown-version", "anae.reverb", "0.9.0", {{"tailSeconds", 0.5}, {"wet", 0.5}}, "UNKNOWN_MODULE"},
    };
    std::vector<std::string> results;
    bool ok = true;
    for (const Case& item : cases) {
        PlanBuild plan;
        plan.frames = 4096;
        plan.addNode("osc", "anae.sine", "0.1.0", {{"frequency", 220.0}});
        plan.addNode("effect", item.moduleId, item.version, item.parameters);
        plan.addConnection("osc", "audioOut", "effect", "audioIn");
        plan.outputNode = "effect";
        const std::string json = plan.toJson();
        std::ofstream(planDir + "/invalid-" + item.name + ".json", std::ios::binary) << json;
        void* engine = ane_engine_create(json.c_str(), json.size());
        const std::string error = ane_engine_last_error();
        if (engine != nullptr) ane_engine_destroy(engine);
        const bool caseOk = engine == nullptr && error.rfind(item.expectedCode, 0) == 0;
        ok = ok && caseOk;
        results.push_back(jsonObject({
            stringField("case", item.name),
            stringField("moduleId", item.moduleId),
            stringField("version", item.version),
            boolField("rejected", engine == nullptr),
            stringField("error", error),
            stringField("expectedCode", item.expectedCode),
            boolField("passed", caseOk),
        }));
    }
    expect(ok, "invalid plans and parameters are rejected with a clear error");
    return jsonObject({boolField("passed", ok), field("cases", jsonArray(results))});
}

// ---------------------------------------------------------------------------
// M2.5-05b alignment checks: FM symmetric frequency clamp, DelayNode feedback
// compensation and the Blink periodic-wave oscillators. Every modified module is
// checked against the reference algorithm model (not just "renders sound"):
//   * FM: bit-exact against the analytic two-operator model with the symmetric
//     [-nyquist, +nyquist] instantaneous-frequency clamp; the same model proves
//     the negative-frequency samples exist and are integrated backwards.
//   * delay: bit-exact against the independent delay-loop model (wet tap
//     T-128, feedback re-entry T) plus an impulse probe that measures where the
//     first wet echo and the first feedback echo land.
//   * triangle/square/sawtooth: bit-exact against a separate K-rate table
//     renderer, the generated tables validated against the defining Fourier
//     partial sum at grid points, and the documented phase/normalisation
//     conventions asserted directly.
// ---------------------------------------------------------------------------

std::vector<float> modelFm(double carrierHz, double ratio, double depth, long long frames, int sampleRate) {
    const double nyquist = sampleRate * 0.5;
    double modulationPhase = 0.0;
    double carrierPhase = 0.0;
    std::vector<float> samples(static_cast<size_t>(frames));
    for (long long frame = 0; frame < frames; ++frame) {
        double carrierFrequency = carrierHz;
        if (!(carrierFrequency > 0.0)) carrierFrequency = 0.0;
        if (carrierFrequency > nyquist) carrierFrequency = nyquist;
        double modulatorFrequency = carrierFrequency * ratio;
        if (modulatorFrequency > nyquist) modulatorFrequency = nyquist;
        const double modulation = std::sin(2.0 * kPi * modulationPhase);
        double instantaneous = carrierFrequency + depth * ratio * carrierFrequency * modulation;
        if (std::isnan(instantaneous)) instantaneous = nyquist;
        else if (instantaneous < -nyquist) instantaneous = -nyquist;
        else if (instantaneous > nyquist) instantaneous = nyquist;
        samples[static_cast<size_t>(frame)] = static_cast<float>(std::sin(2.0 * kPi * carrierPhase));
        double nextCarrier = carrierPhase + instantaneous / sampleRate;
        nextCarrier -= std::floor(nextCarrier);
        carrierPhase = nextCarrier;
        double nextModulation = modulationPhase + modulatorFrequency / sampleRate;
        nextModulation -= std::floor(nextModulation);
        modulationPhase = nextModulation;
    }
    return samples;
}

std::vector<float> modelPeriodicOsc(int shape, float frequency, long long frames, int sampleRate) {
    const anae::periodic::TableSet& tables = anae::periodic::tables(shape, static_cast<float>(sampleRate));
    const anae::periodic::WaveData waveData = anae::periodic::waveDataForFrequency(tables, frequency);
    const float increment = frequency * tables.rateScale;
    const double invSize = 1.0 / static_cast<double>(tables.size);
    const float sizeFloat = static_cast<float>(tables.size);
    double virtualReadIndex = 0.0;
    std::vector<float> samples(static_cast<size_t>(frames));
    for (long long frame = 0; frame < frames; ++frame) {
        samples[static_cast<size_t>(frame)] = anae::periodic::lookup(tables, virtualReadIndex, increment, waveData);
        virtualReadIndex += static_cast<double>(increment);
        virtualReadIndex -= std::floor(virtualReadIndex * invSize) * sizeFloat;
    }
    return samples;
}

std::vector<float> modelDelay(double carrierHz, float gain, int timeFrames, float feedback, float wet,
    long long frames, int sampleRate) {
    const int wetDelay = std::max(128, timeFrames - 128);
    const int loopDelay = wetDelay + 128;
    std::vector<float> line(static_cast<size_t>(std::max(wetDelay, loopDelay) + 2), 0.0f);
    const int maxDelay = static_cast<int>(line.size());
    const float dry = 1.0f - wet;
    double phase = 0.0;
    const double increment = carrierHz / static_cast<double>(sampleRate);
    int writeIndex = 0;
    std::vector<float> samples(static_cast<size_t>(frames));
    for (long long frame = 0; frame < frames; ++frame) {
        const float oscillator = static_cast<float>(std::sin(2.0 * kPi * phase));
        const float input = oscillator * gain;
        phase += increment;
        phase -= std::floor(phase);
        int wetReadIndex = writeIndex - wetDelay;
        while (wetReadIndex < 0) wetReadIndex += maxDelay;
        int loopReadIndex = writeIndex - loopDelay;
        while (loopReadIndex < 0) loopReadIndex += maxDelay;
        const float delayed = line[static_cast<size_t>(wetReadIndex)];
        const float loopSample = line[static_cast<size_t>(loopReadIndex)];
        samples[static_cast<size_t>(frame)] = static_cast<float>((wet * delayed + dry * input)
            * static_cast<float>(fadeGain(frame, frames, sampleRate)));
        line[static_cast<size_t>(writeIndex)] = input + feedback * loopSample;
        ++writeIndex;
        if (writeIndex >= maxDelay) writeIndex = 0;
    }
    return samples;
}

// GenerateBasicWaveform() coefficients + the defining Fourier series evaluated
// directly (no FFT): used to validate the generated tables independently.
double basicCoefficient(int shape, int n) {
    const float pi = 3.14159265358979323846f;
    const float piFactor = 2.0f / (static_cast<float>(n) * pi);
    switch (shape) {
        case anae::periodic::kSine: return n == 1 ? 1.0 : 0.0;
        case anae::periodic::kSquare: return (n & 1) ? static_cast<double>(2.0f * piFactor) : 0.0;
        case anae::periodic::kSawtooth:
            return static_cast<double>(piFactor * ((n & 1) ? 1.0f : -1.0f));
        default:
            if (!(n & 1)) return 0.0;
            return static_cast<double>(2.0f * (piFactor * piFactor)
                * (((((n - 1) >> 1) & 1) != 0) ? -1.0f : 1.0f));
    }
}

// Direct partial sum of the range-0 series at table index `index`.
double directSeriesValue(int shape, int size, int index) {
    const int half = size / 2;
    double sum = 0.0;
    for (int n = 1; n < half; ++n) {
        const double coefficient = basicCoefficient(shape, n);
        if (coefficient != 0.0) {
            sum += coefficient * std::sin(2.0 * kPi * static_cast<double>(n) * static_cast<double>(index)
                / static_cast<double>(size));
        }
    }
    return sum;
}

// Compare a generated table with the defining Fourier series (no FFT). The two
// are proportional up to the range-0 normalisation, so fit that one scale and
// report the relative residual.
double fourierSeriesResidual(int shape, const anae::periodic::TableSet& tables) {
    const float* rangeZero = tables.table(0);
    std::vector<double> series;
    std::vector<int> indices;
    for (int index = 0; index < tables.size; index += 64) {
        indices.push_back(index);
        series.push_back(directSeriesValue(shape, tables.size, index));
    }
    double dot = 0.0;
    double norm = 0.0;
    for (size_t k = 0; k < series.size(); ++k) {
        dot += static_cast<double>(rangeZero[indices[k]]) * series[k];
        norm += series[k] * series[k];
    }
    const double scale = norm > 0.0 ? dot / norm : 1.0;
    double maxValue = 0.0;
    double maxError = 0.0;
    for (size_t k = 0; k < series.size(); ++k) {
        const double table = static_cast<double>(rangeZero[indices[k]]);
        maxValue = std::max(maxValue, std::fabs(table));
        maxError = std::max(maxError, std::fabs(table - scale * series[k]));
    }
    return maxValue > 0.0 ? maxError / maxValue : maxError;
}

std::string checkAlignedModules(const std::string& planDir) {
    std::vector<std::string> results;
    bool ok = true;

    // 1. FM: symmetric clamp + negative instantaneous frequency.
    {
        PlanBuild plan;
        plan.frames = 9600;
        plan.addNode("tone", "anae.fm", "0.1.0", {{"frequency", 220.0}, {"ratio", 2.0}, {"depth", 2.0}});
        plan.addNode("level", "anae.gain", "0.1.0", {{"gain", 0.2}});
        plan.addConnection("tone", "audioOut", "level", "audioIn");
        plan.outputNode = "level";
        const std::string json = plan.toJson();
        std::ofstream(planDir + "/aligned-fm.json", std::ios::binary) << json;
        const RenderOutcome outcome = renderPlan(json);
        const std::vector<float> tone = modelFm(220.0, 2.0, 2.0, outcome.frames, outcome.sampleRate);
        long long differentSamples = -1;
        double maxError = 1.0e9;
        double negativeFraction = 0.0;
        if (outcome.ok) {
            differentSamples = 0;
            maxError = 0.0;
            const double nyquist = outcome.sampleRate * 0.5;
            double modulationPhase = 0.0;
            long long negativeSamples = 0;
            for (long long frame = 0; frame < outcome.frames; ++frame) {
                // The engine applies the float32 gain and then the render-window fade.
                const float expected = static_cast<float>(
                    tone[static_cast<size_t>(frame)] * 0.2f
                    * static_cast<float>(fadeGain(frame, outcome.frames, outcome.sampleRate)));
                const float actual = outcome.samples[static_cast<size_t>(frame)];
                if (actual != expected) {
                    ++differentSamples;
                    maxError = std::max(maxError, std::fabs(static_cast<double>(actual) - static_cast<double>(expected)));
                }
                const double modulation = std::sin(2.0 * kPi * modulationPhase);
                if (220.0 + 880.0 * modulation < 0.0) ++negativeSamples;
                modulationPhase += 440.0 / static_cast<double>(outcome.sampleRate);
                modulationPhase -= std::floor(modulationPhase);
            }
            negativeFraction = outcome.frames > 0
                ? static_cast<double>(negativeSamples) / static_cast<double>(outcome.frames) : 0.0;
            (void)nyquist;
        }
        const bool caseOk = outcome.ok && maxError < 1.0e-9 && outcome.allocations == 0
            && negativeFraction > 0.35 && negativeFraction < 0.50;
        ok = ok && caseOk;
        expect(caseOk, "FM renders the analytic symmetric-clamp model bit-exactly, including negative frequencies");
        results.push_back(jsonObject({
            stringField("name", "fm"),
            boolField("passed", caseOk),
            numField("samples", static_cast<double>(outcome.frames)),
            numField("differentSamples", static_cast<double>(differentSamples)),
            numField("maxAbsDifference", maxError),
            numField("negativeInstantaneousFraction", negativeFraction),
            numField("renderAllocations", outcome.allocations),
        }));
    }

    // 2. Delay: independent feedback-loop model (wet T-128, loop T) + impulse.
    {
        PlanBuild plan;
        plan.frames = 9600;
        plan.addNode("tone", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        plan.addNode("pre", "anae.gain", "0.1.0", {{"gain", 0.35}});
        plan.addNode("echo", "anae.delay", "0.1.0", {{"timeMs", 40.0}, {"feedback", 0.3}, {"wet", 0.5}});
        plan.addConnection("tone", "audioOut", "pre", "audioIn");
        plan.addConnection("pre", "audioOut", "echo", "audioIn");
        plan.outputNode = "echo";
        const std::string json = plan.toJson();
        std::ofstream(planDir + "/aligned-delay.json", std::ios::binary) << json;
        const RenderOutcome outcome = renderPlan(json);
        const std::vector<float> model = modelDelay(330.0, 0.35f, 1920, 0.3f, 0.5f,
            outcome.frames, outcome.sampleRate);
        long long differentSamples = -1;
        double maxError = 1.0e9;
        if (outcome.ok) {
            differentSamples = 0;
            maxError = 0.0;
            for (long long frame = 0; frame < outcome.frames; ++frame) {
                const float actual = outcome.samples[static_cast<size_t>(frame)];
                const float expected = model[static_cast<size_t>(frame)];
                if (actual != expected) {
                    ++differentSamples;
                    maxError = std::max(maxError, std::fabs(static_cast<double>(actual) - static_cast<double>(expected)));
                }
            }
        }

        // Impulse probe: a one-frame gate pulse through the same delay. The first
        // wet echo must land 1792 frames after the pulse (T - 128) and the first
        // feedback echo another 1920 frames later, proving the compensated taps.
        PlanBuild probe;
        probe.frames = 9600;
        probe.addNode("tone", "anae.sine", "0.1.0", {{"frequency", 330.0}});
        probe.addNode("gate", "anae.gate", "0.1.0");
        probe.addNode("echo", "anae.delay", "0.1.0", {{"timeMs", 40.0}, {"feedback", 0.3}, {"wet", 0.5}});
        probe.addConnection("tone", "audioOut", "gate", "audioIn");
        probe.addConnection("gate", "audioOut", "echo", "audioIn");
        probe.addTrigger(0.01, "gate", "open");
        probe.addTrigger(0.01 + 1.0 / 48000.0, "gate", "close");
        probe.outputNode = "echo";
        const std::string probeJson = probe.toJson();
        std::ofstream(planDir + "/aligned-delay-impulse.json", std::ios::binary) << probeJson;
        const RenderOutcome impulse = renderPlan(probeJson);
        long long pulseFrame = -1;
        long long firstWet = -1;
        long long secondEcho = -1;
        long long strayBefore = -1;
        double secondEchoPeak = 0.0;
        if (impulse.ok) {
            for (long long frame = 0; frame < impulse.frames; ++frame) {
                const double value = std::fabs(static_cast<double>(impulse.samples[static_cast<size_t>(frame)]));
                if (pulseFrame < 0 && value > 1.0e-4) pulseFrame = frame;
            }
            if (pulseFrame >= 0) {
                for (long long frame = pulseFrame + 8; frame < impulse.frames; ++frame) {
                    if (std::fabs(static_cast<double>(impulse.samples[static_cast<size_t>(frame)])) > 1.0e-4) {
                        firstWet = frame;
                        break;
                    }
                }
                for (long long frame = firstWet + 64; firstWet >= 0 && frame < impulse.frames; ++frame) {
                    const double value = std::fabs(static_cast<double>(impulse.samples[static_cast<size_t>(frame)]));
                    if (value > 1.0e-4) {
                        secondEcho = frame;
                        secondEchoPeak = value;
                        break;
                    }
                }
                // Nothing may appear between the dry pulse and the first wet echo.
                for (long long frame = pulseFrame + 8; frame < pulseFrame + 1700; ++frame) {
                    if (std::fabs(static_cast<double>(impulse.samples[static_cast<size_t>(frame)])) > 1.0e-4) {
                        strayBefore = frame;
                        break;
                    }
                }
            }
        }
        const bool wetTapOk = pulseFrame >= 0 && firstWet == pulseFrame + 1792 && strayBefore < 0;
        const bool loopTapOk = secondEcho == pulseFrame + 1792 + 1920 && secondEchoPeak > 1.0e-4;
        const bool caseOk = outcome.ok && differentSamples == 0 && outcome.allocations == 0
            && impulse.ok && wetTapOk && loopTapOk;
        ok = ok && caseOk;
        expect(caseOk, "delay matches the compensated feedback-loop model and the 1792/1920 taps");
        results.push_back(jsonObject({
            stringField("name", "delay"),
            boolField("passed", caseOk),
            numField("differentSamples", static_cast<double>(differentSamples)),
            numField("maxAbsDifference", maxError),
            numField("pulseFrame", static_cast<double>(pulseFrame)),
            numField("firstWetEchoFrame", static_cast<double>(firstWet)),
            numField("wetEchoDelay", static_cast<double>(firstWet - pulseFrame)),
            numField("secondEchoFrame", static_cast<double>(secondEcho)),
            numField("secondEchoDelay", static_cast<double>(secondEcho - firstWet)),
            boolField("noStrayBeforeWetEcho", strayBefore < 0),
            numField("renderAllocations", outcome.allocations + impulse.allocations),
        }));
    }

    // 3. Periodic-wave oscillators: table generation, K-rate integration and the
    //    documented phase / normalisation conventions.
    {
        struct Case { const char* name; const char* moduleId; int shape; double frequency; };
        static const Case cases[] = {
            {"triangle", "anae.triangle", anae::periodic::kTriangle, 55.0},
            {"square", "anae.square", anae::periodic::kSquare, 55.0},
            {"sawtooth", "anae.sawtooth", anae::periodic::kSawtooth, 55.0},
        };
        std::vector<std::string> caseResults;
        bool casesOk = true;
        for (const Case& item : cases) {
            PlanBuild plan;
            plan.frames = 9600;
            plan.addNode("tone", item.moduleId, "0.1.0", {{"frequency", item.frequency}});
            plan.outputNode = "tone";
            const std::string json = plan.toJson();
            std::ofstream(planDir + std::string("/aligned-") + item.name + ".json", std::ios::binary) << json;
            const RenderOutcome outcome = renderPlan(json);
            long long differentSamples = -1;
            double maxError = 1.0e9;
            if (outcome.ok) {
                const std::vector<float> model = modelPeriodicOsc(item.shape,
                    static_cast<float>(item.frequency), outcome.frames, outcome.sampleRate);
                differentSamples = 0;
                maxError = 0.0;
                for (long long frame = 0; frame < outcome.frames; ++frame) {
                    const float actual = outcome.samples[static_cast<size_t>(frame)];
                    const float expected = static_cast<float>(model[static_cast<size_t>(frame)]
                        * static_cast<float>(fadeGain(frame, outcome.frames, outcome.sampleRate)));
                    if (actual != expected) {
                        ++differentSamples;
                        maxError = std::max(maxError,
                            std::fabs(static_cast<double>(actual) - static_cast<double>(expected)));
                    }
                }
            }
            // Table-generation validation against the defining Fourier series.
            const anae::periodic::TableSet& tables = anae::periodic::tables(item.shape, 48000.0f);
            const double seriesError = fourierSeriesResidual(item.shape, tables);
            // Phase convention measured on the rendered wave: the basic shapes
            // are odd functions with a positive slope at phase 0, so the first
            // and third quarter-cycle points are positive / negative.
            const auto quarterSample = [&](double cycles) -> double {
                if (!outcome.ok) return 1.0e9;
                const long long frame = std::llround(cycles * outcome.sampleRate / item.frequency);
                if (frame < 0 || frame >= outcome.frames) return 1.0e9;
                return static_cast<double>(outcome.samples[static_cast<size_t>(frame)]);
            };
            const double firstQuarter = quarterSample(7.25);
            const double thirdQuarter = quarterSample(7.75);
            const double firstValue = outcome.ok ? static_cast<double>(outcome.samples[0]) : 1.0e9;
            const double frequencyReading = outcome.ok
                ? measureFrequency(outcome.samples, 512, outcome.frames - 512, outcome.sampleRate) : -1.0;
            const bool caseOk = outcome.ok && differentSamples == 0 && outcome.allocations == 0
                && seriesError < 2.0e-3
                && firstQuarter > 0.05 && thirdQuarter < -0.05
                && std::fabs(firstValue) < 0.02
                && std::fabs(frequencyReading - item.frequency) < 0.1;
            casesOk = casesOk && caseOk;
            caseResults.push_back(jsonObject({
                stringField("name", item.name),
                boolField("passed", caseOk),
                numField("differentSamples", static_cast<double>(differentSamples)),
                numField("maxAbsDifference", maxError),
                numField("fourierSeriesResidual", seriesError),
                numField("firstSample", firstValue),
                numField("firstQuarterValue", firstQuarter),
                numField("thirdQuarterValue", thirdQuarter),
                numField("measuredFrequency", frequencyReading),
                numField("renderAllocations", outcome.allocations),
            }));
        }
        expect(casesOk, "periodic-wave oscillators match the band-limited table model and conventions");
        results.push_back(jsonObject({
            stringField("name", "oscillators"),
            boolField("passed", casesOk),
            field("cases", jsonArray(caseResults)),
        }));
    }

    // 4. Tables are generated for every shape/sample rate once; the FM and delay
    //    paths must not allocate during render (checked per case above).
    return jsonObject({boolField("passed", ok), field("cases", jsonArray(results))});
}

// ---------------------------------------------------------------------------
// Module coverage.
// ---------------------------------------------------------------------------

std::string moduleCoverageJson() {
    // 27 module ids / 28 versions. `audible` names the hard self-check that
    // proves the module produces sound (or, for control-only modules, that it
    // drives sound); `webAudioCompared` is true only for the versions exercised
    // by the Web Audio comparison plans under work/m2-5-native-engine/plans.
    struct Entry {
        const char* moduleId; const char* version; const char* audible;
        bool webAudioCompared; const char* comparisonPlan; const char* note;
    };
    static const Entry entries[] = {
        {"anae.sine", "0.1.0", "minimal", true, "minimal", "analytic sine, same phase convention as OscillatorNode"},
        {"anae.triangle", "0.1.0", "alignedModules", false, "", "Blink band-limited periodic-wave tables (4096-point, 36 ranges, K-rate linear interpolation)"},
        {"anae.square", "0.1.0", "alignedModules", false, "", "Blink periodic-wave tables with the truncated-series peak normalisation (0.8482x)"},
        {"anae.sawtooth", "0.1.0", "alignedModules", false, "", "Blink periodic-wave tables; the sawtooth half-cycle phase convention comes from the table coefficients"},
        {"anae.fm", "0.1.0", "alignedModules", false, "", "two-operator sine FM; instantaneous frequency clamped to [-nyquist, +nyquist] like OscillatorNode.frequency"},
        {"anae.white-noise", "0.1.0", "noise", false, "", "seeded mulberry32/FNV-1a, same sequence as the Web Audio renderer"},
        {"anae.pink-noise", "0.1.0", "noise", false, "", "same one-pole pink chain and seed"},
        {"anae.noise-burst", "0.1.0", "noise", false, "", "same quadratic envelope and seed"},
        {"anae.sample-player", "0.1.0", "samples", true, "sample-two-instances", "one-shot at render start"},
        {"anae.sample-player", "0.2.0", "samples", true, "sample-two-instances", "start/stop/loop transport, sample-accurate"},
        {"anae.gain", "0.1.0", "minimal", true, "minimal", "gain + envelope + LFO modulationIn"},
        {"anae.pan", "0.1.0", "moduleSmoke", false, "", "StereoPanner equal-power spec"},
        {"anae.mixer", "0.1.0", "sharedModulation", true, "shared-modulation", "1-8 inputs, channel-aware sum"},
        {"anae.gate", "0.1.0", "events", true, "events", "timeline + event-source events at ceil(t*sampleRate)"},
        {"anae.lfo", "0.1.0", "sharedModulation", true, "shared-modulation", "control output, fan-out to many targets"},
        {"anae.event-source", "0.1.0", "events", true, "events", "compile-time event table, no audio node"},
        {"anae.lowpass", "0.1.0", "moduleSmoke", false, "", "RBJ biquad, Q in dB"},
        {"anae.highpass", "0.1.0", "moduleSmoke", false, "", "RBJ biquad, Q in dB"},
        {"anae.bandpass", "0.1.0", "moduleSmoke", false, "", "RBJ constant 0 dB peak gain"},
        {"anae.notch", "0.1.0", "moduleSmoke", false, "", "RBJ notch"},
        {"anae.parametric-eq", "0.1.0", "moduleSmoke", false, "", "RBJ peaking"},
        {"anae.distortion", "0.1.0", "moduleSmoke", false, "", "4096-point hard clip; reference 4x oversampling delay not reproduced"},
        {"anae.saturation", "0.1.0", "moduleSmoke", false, "", "4096-point tanh curve; reference 4x oversampling delay not reproduced"},
        {"anae.delay", "0.1.0", "alignedModules", false, "", "feedback loop with the reference compensation: wet tap T-128, re-entry T (48 kHz: 1792/1920 frames)"},
        {"anae.reverb", "0.1.0", "newModules:reverb", false, "", "generated unit-energy IR, staged FFT convolution, zero latency"},
        {"anae.modal-resonator", "0.1.0", "newModules:modal-resonator", false, "", "four-mode unit-energy IR, staged FFT convolution, gain"},
        {"anae.compressor", "0.1.0", "newModules:compressor", false, "", "Blink DynamicsCompressor port, 6 ms look-ahead delay"},
        {"anae.limiter", "0.1.0", "newModules:limiter", false, "", "DynamicsCompressor + 4096-point ceiling WaveShaper"},
    };
    std::vector<std::string> items;
    for (const Entry& entry : entries) {
        items.push_back(jsonObject({
            stringField("moduleId", entry.moduleId),
            stringField("version", entry.version),
            stringField("status", "implemented"),
            boolField("loadable", true),
            stringField("audible", entry.audible),
            boolField("webAudioCompared", entry.webAudioCompared),
            stringField("comparisonPlan", entry.comparisonPlan),
            stringField("note", entry.note),
        }));
    }
    return jsonArray(items);
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

bool writeTextFile(const std::string& path, const std::string& content) {
    std::ofstream file(path, std::ios::binary);
    if (!file) return false;
    file.write(content.data(), static_cast<std::streamsize>(content.size()));
    return static_cast<bool>(file);
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        std::fprintf(stderr, "usage: anae-selfcheck <output-dir>\n");
        return 1;
    }
    const std::string outputDir = argc > 1 ? argv[1] : ".";
    const std::string selfcheckDir = outputDir + "/selfcheck";
    const std::string planDir = selfcheckDir + "/plans";

    std::string checks;
    auto addCheck = [&](const char* name, const std::string& value) {
        if (!checks.empty()) checks += ",";
        checks += jsonQuote(name) + ":" + value;
    };
    addCheck("minimal", checkMinimal(planDir));
    addCheck("sharedModulation", checkSharedModulation(planDir));
    addCheck("events", checkEvents(planDir));
    addCheck("samples", checkSamples(planDir));
    addCheck("twoInstances", checkTwoInstances(planDir));
    addCheck("swap", checkSwap(planDir));
    addCheck("swapContinuity", checkSwapContinuity(planDir));
    addCheck("swapDuration", checkSwapDuration(planDir));
    addCheck("swapBlockSchedules", checkSwapBlockSchedules(planDir));
    addCheck("fractionalDelay", checkFractionalDelay(planDir));
    addCheck("delayHistory", checkDelayHistory(planDir));
    addCheck("noise", checkNoise(planDir));
    addCheck("alignedModules", checkAlignedModules(planDir));
    addCheck("newModules", checkNewModules(planDir));
    addCheck("moduleSmoke", checkModuleSmoke(planDir));
    addCheck("performance", checkPerformance(planDir));
    addCheck("explicitErrors", checkExplicitErrors(planDir));

    const std::string json = jsonObject({
        stringField("engine", "native"),
        stringField("schemaVersion", "anae-native-engine-selfcheck/1"),
        numField("failures", static_cast<double>(g_failures)),
        boolField("passed", g_failures == 0),
        field("checks", "{" + checks + "}"),
        field("moduleCoverage", moduleCoverageJson()),
        field("build", jsonObject({
            stringField("toolchain", "Zig 0.15.2 (clang 20.1.2), miniaudio 0.11.26"),
            stringField("note", "binary sha256 is merged by selfcheck.ps1 from build/build.json"),
        })),
    });
    writeTextFile(selfcheckDir + "/results-selfcheck.json", json);
    std::printf("%s\n", json.c_str());
    std::fprintf(stderr, "selfcheck failures: %d\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}

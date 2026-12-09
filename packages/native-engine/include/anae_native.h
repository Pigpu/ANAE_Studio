/*
 * ANAE native engine · C ABI
 *
 * M2.5-05a. The engine consumes one prepared plan (`anae-native-plan/1`, see
 * packages/native-engine/NATIVE_PLAN.md), renders PCM natively and reports
 * timing. The control side prepares/frees plans; the render path only reads
 * prepared state.
 *
 * Return conventions (also documented in README.md):
 *   ane_engine_create  -> engine pointer, or NULL on failure. On failure the
 *                         reason is available from ane_engine_last_error().
 *   ane_engine_render  -> 0 success; -1 NULL engine/out; -2 frames <= 0;
 *                         -3 frames > plan.blockFrames; -4 internal graph error.
 *                         Writes frames*channels interleaved float32 samples.
 *                         Calls past the plan's `frames` write silence and do
 *                         not advance the node graph; a block that straddles
 *                         the end advances it only up to `frames`, so the node
 *                         state does not depend on the host's block schedule.
 *   ane_engine_swap    -> 0 success; -1 NULL engine; -2 invalid plan or plan
 *                         that does not exist (reason via
 *                         ane_engine_last_error()); -3 a valid plan that cannot
 *                         be swapped in because it changes sampleRate,
 *                         blockFrames or channels. A successful swap copies the
 *                         compatible render state (node id + moduleId@version),
 *                         publishes the replacement and its duration, and takes
 *                         effect on the next render block; a rejected swap
 *                         leaves the running plan, its state and its duration
 *                         untouched.
 *   ane_engine_stats   -> void. Writes up to `count` of the six values; a NULL
 *                         engine or out, or count <= 0, is ignored. (Earlier
 *                         comments promised an int return code here; the
 *                         declaration and definition have always been void and
 *                         that is the contract M2.5-06 binds to.)
 *   ane_engine_destroy -> releases the engine, including any pending or retired
 *                         plan. The control side calls it when the engine is no
 *                         longer rendering.
 *
 * Duration, fade and the plan_info visible point (M2.5-05b):
 *   - ane_engine_plan_info()[3] is the `frames` of the plan the engine has
 *     published. It changes on create and on every successful swap at the moment
 *     swap returns, i.e. before the replacement renders its first block.
 *   - Playback position is engine-global and is not reset by a swap. Each render
 *     call derives the 8 ms fade-in and the 8 ms tail fade from that position and
 *     the published plan's `frames`. A swap to a longer plan therefore cancels an
 *     in-progress tail fade and keeps sounding to the new end; a swap to a
 *     shorter plan applies the new tail at the current position and renders
 *     silence immediately when the position is already at or past the new end.
 *   - Rendering past the published plan's `frames` writes silence; a block that
 *     crosses the end is audible up to the end and silent for the rest of the
 *     block. A rejected swap does not change the reported duration.
 *
 * The five ABI functions above are exactly the M2.5-05 contract. The
 * diagnostics helpers are additive and never touch the render path.
 *
 * Build targets (build.ps1): Windows exe runner + self-check, `anae-native.dll`
 * (x86_64-windows-gnu, exports every function in this header), and the
 * wasm32-wasi reactor/CLI modules for the Chrome AudioWorklet host.
 */
#ifndef ANAE_NATIVE_H
#define ANAE_NATIVE_H

#include <stddef.h>

#if defined(__cplusplus)
extern "C" {
#endif

/* Control side: parse a prepared plan, allocate node/sample storage. */
void* ane_engine_create(const char* plan_json, size_t length);

/* Audio side (any thread, preallocated buffers, no allocation/lock/parse). */
int ane_engine_render(void* engine, float* out, int frames);

/* Control side: prepare a replacement plan for the next block boundary. The
 * compatible render state of nodes with the same node id and moduleId@version
 * is carried over; the replacement's `frames` becomes the duration reported by
 * ane_engine_plan_info when this call returns, and rendering applies it at the
 * current playback position from the next block on. A rejected plan leaves the
 * running plan and its duration untouched. */
int ane_engine_swap(void* engine, const char* plan_json, size_t length);

/*
 * Reports, in order:
 *   [0] prepared nodes, [1] prepared connections, [2] rendered blocks,
 *   [3] max block microseconds, [4] blocks over the block budget,
 *   [5] swaps published.
 * The budget is blockFrames / sampleRate * 1e6 microseconds.
 */
void ane_engine_stats(void* engine, double* out_stats, int count);

/* Control side: release the engine. */
void ane_engine_destroy(void* engine);

/* ---- Additive diagnostics (control side / tests only) ---- */

/* NUL-terminated last error, or "" when the last control call succeeded. */
const char* ane_engine_last_error(void);

/* Scratch allocation helpers for hosts that write plans into WASM memory. */
void* ane_alloc(size_t size);
void ane_free(void* ptr);

/*
 * Number of heap allocation calls made from inside ane_engine_render so far
 * (must stay 0: the render path must not allocate). Test instrumentation.
 */
unsigned ane_engine_render_allocations(void* engine);

/*
 * Engine geometry, for offline runners: [0]=sampleRate, [1]=blockFrames,
 * [2]=channels, [3]=frames of the published plan. Additive, control side only.
 * [3] is visible immediately after a successful create/swap, even though a
 * swapped plan starts rendering with the next block; see the duration paragraph
 * at the top of this header.
 */
int ane_engine_plan_info(void* engine, double* out, int count);

#if defined(__cplusplus)
}
#endif

#endif /* ANAE_NATIVE_H */

import mp3 from "@audio/encode-mp3";

export type AudioFormat = "wav" | "mp3";
export type WavSampleRate = 44100 | 48000;
export type Mp3Bitrate = 128 | 192;

const ascii = (view: DataView, offset: number, length: number) => {
  let text = "";
  for (let index = 0; index < length; index += 1) text += String.fromCharCode(view.getUint8(offset + index));
  return text;
};

export function decodeMonoPcm16Wav(buffer: ArrayBuffer): Float32Array {
  if (buffer.byteLength < 44) throw new Error("WAV 文件过短。");
  const view = new DataView(buffer);
  if (ascii(view, 0, 4) !== "RIFF" || ascii(view, 8, 4) !== "WAVE") throw new Error("不是 RIFF/WAVE 文件。");
  if (view.getUint16(20, true) !== 1) throw new Error("WAV 不是 PCM 编码。");
  if (view.getUint16(22, true) !== 1) throw new Error("WAV 不是单声道。");
  if (view.getUint16(34, true) !== 16) throw new Error("WAV 不是 16 位采样。");
  const dataSize = view.getUint32(40, true);
  if (44 + dataSize > buffer.byteLength) throw new Error("WAV 数据长度不完整。");
  const samples = new Float32Array(dataSize / 2);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = view.getInt16(44 + index * 2, true) / 32768;
  }
  return samples;
}

export async function encodeMonoMp3(samples: Float32Array, sampleRate: WavSampleRate, bitrate: Mp3Bitrate): Promise<Blob> {
  const encoder = await mp3({ sampleRate, channels: 1, bitrate });
  try {
    const chunks = [encoder.encode([samples]), encoder.flush()];
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    const head = encoder.head?.();
    if (head && head.length > 0) output.set(head.subarray(0, Math.min(head.length, output.length)), 0);
    return new Blob([output], { type: "audio/mpeg" });
  } finally {
    encoder.free();
  }
}
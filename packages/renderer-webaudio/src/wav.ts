export function encodeMonoPcm16(samples: Float32Array, sampleRateHz: number): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const data = new DataView(new ArrayBuffer(44 + dataSize));
  data.setUint32(0, 0x52494646); // RIFF
  data.setUint32(4, data.byteLength - 8, true);
  data.setUint32(8, 0x57415645); // WAVE
  data.setUint32(12, 0x666d7420); // fmt
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); // PCM
  data.setUint16(22, 1, true); // Mono
  data.setUint32(24, sampleRateHz, true);
  data.setUint32(28, sampleRateHz * bytesPerSample, true);
  data.setUint16(32, bytesPerSample, true);
  data.setUint16(34, 16, true);
  data.setUint32(36, 0x64617461); // data
  data.setUint32(40, dataSize, true);

  for (const [index, sample] of samples.entries()) {
    if (!Number.isFinite(sample)) throw new Error("Rendered audio contains a non-finite sample.");
    const bounded = Math.min(1, Math.max(-1, sample));
    const pcm = Math.round(bounded * (bounded < 0 ? 32768 : 32767));
    data.setInt16(44 + index * bytesPerSample, pcm, true);
  }
  return new Blob([data.buffer], { type: "audio/wav" });
}

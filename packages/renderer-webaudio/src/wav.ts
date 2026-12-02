export function encodeMonoPcm16(samples: Float32Array, sampleRateHz: number): Blob {
  return encodePcm16([samples], sampleRateHz);
}

/**
 * Encode one buffer per channel as 16-bit PCM WAV. Channels are interleaved in
 * the order given, which for stereo is left then right.
 */
export function encodePcm16(channels: readonly Float32Array[], sampleRateHz: number): Blob {
  const channelCount = channels.length;
  if (channelCount === 0 || channelCount > 2) throw new Error("Only mono and stereo WAV are supported.");
  const frames = channels[0]!.length;
  if (channels.some(channel => channel.length !== frames)) throw new Error("Every channel needs the same frame count.");
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample * channelCount;
  const dataSize = frames * blockAlign;
  const data = new DataView(new ArrayBuffer(44 + dataSize));
  data.setUint32(0, 0x52494646); // RIFF
  data.setUint32(4, data.byteLength - 8, true);
  data.setUint32(8, 0x57415645); // WAVE
  data.setUint32(12, 0x666d7420); // fmt
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true); // PCM
  data.setUint16(22, channelCount, true);
  data.setUint32(24, sampleRateHz, true);
  data.setUint32(28, sampleRateHz * blockAlign, true);
  data.setUint16(32, blockAlign, true);
  data.setUint16(34, 16, true);
  data.setUint32(36, 0x64617461); // data
  data.setUint32(40, dataSize, true);

  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const sample = channels[channel]![frame]!;
      if (!Number.isFinite(sample)) throw new Error("Rendered audio contains a non-finite sample.");
      const bounded = Math.min(1, Math.max(-1, sample));
      const pcm = Math.round(bounded * (bounded < 0 ? 32768 : 32767));
      data.setInt16(44 + frame * blockAlign + channel * bytesPerSample, pcm, true);
    }
  }
  return new Blob([data.buffer], { type: "audio/wav" });
}

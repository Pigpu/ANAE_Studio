export interface MonitorBranch {
  readonly branch: GainNode;
  readonly splitter: ChannelSplitterNode;
  readonly left: AnalyserNode;
  readonly right: AnalyserNode;
  disconnect(): void;
}

/**
 * Connect a monitoring branch without touching the speaker path. Each step is
 * rolled back if a later node or connection fails, so a failed analyser setup
 * cannot leave a live branch attached to the preview output.
 */
export function connectMonitorBranch(output: AudioNode, context: BaseAudioContext): MonitorBranch {
  let branch: GainNode | undefined;
  let splitter: ChannelSplitterNode | undefined;
  let left: AnalyserNode | undefined;
  let right: AnalyserNode | undefined;

  const disconnect = () => {
    if (output !== undefined && branch !== undefined) {
      try { output.disconnect(branch); } catch { /* already disconnected */ }
    }
    try { branch?.disconnect(); } catch { /* already disconnected */ }
    try { splitter?.disconnect(); } catch { /* already disconnected */ }
    try { left?.disconnect(); } catch { /* already disconnected */ }
    try { right?.disconnect(); } catch { /* already disconnected */ }
  };

  try {
    branch = context.createGain();
    branch.channelCount = 2;
    branch.channelCountMode = "explicit";
    branch.channelInterpretation = "speakers";
    output.connect(branch);

    splitter = context.createChannelSplitter(2);
    branch.connect(splitter);

    left = context.createAnalyser();
    splitter.connect(left, 0);

    right = context.createAnalyser();
    splitter.connect(right, 1);

    return { branch, splitter, left, right, disconnect };
  } catch (error) {
    disconnect();
    throw error;
  }
}
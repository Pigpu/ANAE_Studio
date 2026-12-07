// M2-R-14 candidate: the built-in DSP module definitions a public SDK
// consumer needs in order to discover modules, build graphs and render them
// without importing apps/anae-editor.
//
// The list mirrors the Studio registry (24 built-in module ids / 25 versioned
// definitions at the baseline commit). It is data only: the Waveform plugin
// modules are declared here through their public plugin manifest, while the
// browser-side oscillator factory stays in the editor. A later task should make
// the editor register from this list instead of duplicating it; until then the
// two copies must stay in sync (see the M2-R-14 proposal).

import type { NodeDefinition, PluginManifest } from "../../contracts/src/index.ts";

export const builtinModuleDefinitions: readonly NodeDefinition[] = [
  {
    "id": "anae.sine",
    "version": "0.1.0",
    "description": "Sine oscillator",
    "inputs": [],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 8000,
        "default": 440,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.fm",
    "version": "0.1.0",
    "description": "Two-operator FM: sine carrier and modulator",
    "inputs": [],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Carrier frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 8000,
        "default": 440,
        "automatable": true
      },
      {
        "id": "ratio",
        "description": "Modulator-to-carrier frequency ratio",
        "unit": "ratio",
        "minimum": 0.25,
        "maximum": 12,
        "default": 2,
        "automatable": false
      },
      {
        "id": "depth",
        "description": "FM depth as modulation index (0 = pure sine)",
        "unit": "ratio",
        "minimum": 0,
        "maximum": 10,
        "default": 2,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.white-noise",
    "version": "0.1.0",
    "description": "Seeded white noise",
    "inputs": [],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": []
  },
  {
    "id": "anae.pink-noise",
    "version": "0.1.0",
    "description": "Seeded pink noise",
    "inputs": [],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": []
  },
  {
    "id": "anae.noise-burst",
    "version": "0.1.0",
    "description": "One short seeded noise impulse for impacts and resonator excitation",
    "inputs": [],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "duration",
        "description": "Length of the decaying noise burst",
        "unit": "s",
        "minimum": 0.005,
        "maximum": 0.08,
        "default": 0.018,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.lowpass",
    "version": "0.1.0",
    "description": "Low-pass filter",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Cutoff frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 20000,
        "default": 1000,
        "automatable": true
      },
      {
        "id": "resonance",
        "description": "Resonance",
        "unit": "dB",
        "minimum": -40,
        "maximum": 40,
        "default": 0,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.highpass",
    "version": "0.1.0",
    "description": "High-pass filter",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Cutoff frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 20000,
        "default": 1000,
        "automatable": true
      },
      {
        "id": "resonance",
        "description": "Resonance",
        "unit": "dB",
        "minimum": -40,
        "maximum": 40,
        "default": 0,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.bandpass",
    "version": "0.1.0",
    "description": "Band-pass filter",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Center frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 20000,
        "default": 1000,
        "automatable": true
      },
      {
        "id": "q",
        "description": "Q",
        "unit": "ratio",
        "minimum": 0.1,
        "maximum": 20,
        "default": 1,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.notch",
    "version": "0.1.0",
    "description": "Notch filter",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Center frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 20000,
        "default": 1000,
        "automatable": true
      },
      {
        "id": "q",
        "description": "Q",
        "unit": "ratio",
        "minimum": 0.1,
        "maximum": 20,
        "default": 1,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.parametric-eq",
    "version": "0.1.0",
    "description": "Parametric EQ (peaking)",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Center frequency",
        "unit": "Hz",
        "minimum": 20,
        "maximum": 20000,
        "default": 1000,
        "automatable": true
      },
      {
        "id": "q",
        "description": "Q",
        "unit": "ratio",
        "minimum": 0.1,
        "maximum": 20,
        "default": 1,
        "automatable": true
      },
      {
        "id": "gain",
        "description": "Band gain",
        "unit": "dB",
        "minimum": -24,
        "maximum": 24,
        "default": 0,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.distortion",
    "version": "0.1.0",
    "description": "Hard-clip distortion",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "drive",
        "description": "Drive",
        "unit": "ratio",
        "minimum": 1,
        "maximum": 10,
        "default": 2,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.saturation",
    "version": "0.1.0",
    "description": "Soft saturation (tanh)",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "drive",
        "description": "Drive",
        "unit": "ratio",
        "minimum": 1,
        "maximum": 10,
        "default": 2,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.delay",
    "version": "0.1.0",
    "description": "Delay with feedback and wet/dry mix",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "timeMs",
        "description": "Delay time (ms)",
        "unit": "unitless",
        "minimum": 10,
        "maximum": 1000,
        "default": 200,
        "automatable": false
      },
      {
        "id": "feedback",
        "description": "Feedback",
        "unit": "ratio",
        "minimum": 0,
        "maximum": 0.9,
        "default": 0.3,
        "automatable": false
      },
      {
        "id": "wet",
        "description": "Wet mix",
        "unit": "ratio",
        "minimum": 0,
        "maximum": 1,
        "default": 0.3,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.reverb",
    "version": "0.1.0",
    "description": "Convolution reverb with generated impulse response",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "tailSeconds",
        "description": "Reverb tail",
        "unit": "s",
        "minimum": 0.2,
        "maximum": 3,
        "default": 1,
        "automatable": false
      },
      {
        "id": "wet",
        "description": "Wet mix",
        "unit": "ratio",
        "minimum": 0,
        "maximum": 1,
        "default": 0.3,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.modal-resonator",
    "version": "0.1.0",
    "description": "Modal resonator: short excitation into a metallic ring",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "frequency",
        "description": "Fundamental resonance frequency",
        "unit": "Hz",
        "minimum": 40,
        "maximum": 2000,
        "default": 440,
        "automatable": false
      },
      {
        "id": "decay",
        "description": "Decay time to -60 dB (T60)",
        "unit": "s",
        "minimum": 0.05,
        "maximum": 1.2,
        "default": 0.6,
        "automatable": false
      },
      {
        "id": "gain",
        "description": "Output gain",
        "unit": "linear",
        "minimum": 0,
        "maximum": 1,
        "default": 0.8,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.compressor",
    "version": "0.1.0",
    "description": "Downward compressor",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "threshold",
        "description": "Threshold (dBFS)",
        "unit": "dB",
        "minimum": -60,
        "maximum": 0,
        "default": -24,
        "automatable": false
      },
      {
        "id": "ratio",
        "description": "Ratio",
        "unit": "ratio",
        "minimum": 1,
        "maximum": 20,
        "default": 4,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.limiter",
    "version": "0.1.0",
    "description": "Brickwall sample limiter",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "ceiling",
        "description": "Peak ceiling (dBFS)",
        "unit": "dB",
        "minimum": -24,
        "maximum": 0,
        "default": -1,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.gain",
    "version": "0.1.0",
    "description": "Gain",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      },
      {
        "id": "modulationIn",
        "kind": "control"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "gain",
        "description": "Gain",
        "unit": "linear",
        "minimum": 0,
        "maximum": 1,
        "default": 0.6,
        "automatable": true
      }
    ]
  },
  {
    "id": "anae.sample-player",
    "version": "0.1.0",
    "description": "Play an imported WAV or MP3 sample",
    "inputs": [],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "sampleId",
        "description": "Imported sample handle",
        "unit": "unitless",
        "minimum": 1,
        "maximum": 2147483647,
        "default": 1,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.sample-player",
    "version": "0.2.0",
    "description": "Play an imported WAV or MP3 sample with start/stop event transport and optional looping",
    "inputs": [
      {
        "id": "start",
        "kind": "event"
      },
      {
        "id": "stop",
        "kind": "event"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "sampleId",
        "description": "Imported sample handle",
        "unit": "unitless",
        "minimum": 1,
        "maximum": 2147483647,
        "default": 1,
        "automatable": false
      },
      {
        "id": "loop",
        "description": "Loop until a stop event (0 = play once, 1 = loop)",
        "unit": "unitless",
        "minimum": 0,
        "maximum": 1,
        "default": 0,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.pan",
    "version": "0.1.0",
    "description": "Equal-power stereo pan",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "pan",
        "description": "Pan (-1 left, 0 centre, 1 right)",
        "unit": "ratio",
        "minimum": -1,
        "maximum": 1,
        "default": 0,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.gate",
    "version": "0.1.0",
    "description": "Audio gate driven by timeline trigger events",
    "inputs": [
      {
        "id": "audioIn",
        "kind": "audio"
      },
      {
        "id": "open",
        "kind": "event"
      },
      {
        "id": "close",
        "kind": "event"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": []
  },
  {
    "id": "anae.lfo",
    "version": "0.1.0",
    "description": "Low-frequency oscillator for control connections",
    "inputs": [],
    "outputs": [
      {
        "id": "controlOut",
        "kind": "control"
      }
    ],
    "parameters": [
      {
        "id": "rate",
        "description": "Rate (Hz)",
        "unit": "Hz",
        "minimum": 0.1,
        "maximum": 20,
        "default": 4,
        "automatable": false
      },
      {
        "id": "depth",
        "description": "Depth",
        "unit": "ratio",
        "minimum": 0,
        "maximum": 1,
        "default": 0.5,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.mixer",
    "version": "0.1.0",
    "description": "Mix up to eight audio inputs",
    "inputs": [
      {
        "id": "in1",
        "kind": "audio"
      },
      {
        "id": "in2",
        "kind": "audio"
      },
      {
        "id": "in3",
        "kind": "audio"
      },
      {
        "id": "in4",
        "kind": "audio"
      },
      {
        "id": "in5",
        "kind": "audio"
      },
      {
        "id": "in6",
        "kind": "audio"
      },
      {
        "id": "in7",
        "kind": "audio"
      },
      {
        "id": "in8",
        "kind": "audio"
      }
    ],
    "outputs": [
      {
        "id": "audioOut",
        "kind": "audio"
      }
    ],
    "parameters": [
      {
        "id": "inputs",
        "description": "Active input count",
        "unit": "unitless",
        "minimum": 1,
        "maximum": 8,
        "default": 2,
        "automatable": false
      }
    ]
  },
  {
    "id": "anae.event-source",
    "version": "0.1.0",
    "description": "Deterministic scheduled trigger source for event connections",
    "inputs": [],
    "outputs": [
      {
        "id": "eventOut",
        "kind": "event"
      }
    ],
    "parameters": [
      {
        "id": "atSeconds",
        "description": "First trigger time from instance start",
        "unit": "s",
        "minimum": 0,
        "maximum": 30,
        "default": 0.1,
        "automatable": false
      },
      {
        "id": "intervalSeconds",
        "description": "Delay between repeated triggers (0 = single trigger)",
        "unit": "s",
        "minimum": 0,
        "maximum": 10,
        "default": 0,
        "automatable": false
      },
      {
        "id": "count",
        "description": "Number of triggers",
        "unit": "unitless",
        "minimum": 1,
        "maximum": 16,
        "default": 1,
        "automatable": false
      }
    ]
  }
]
/**
 * The manifest of the waveform plugin shipped with the Studio registry
 * (anae.triangle, anae.square, anae.sawtooth). Plugin status is declared
 * metadata; it is never a measurement.
 */
export const bundledPluginManifests: readonly PluginManifest[] = [{
  "schemaVersion": "0.1.0",
  "id": "anae.waveform-plugin",
  "version": "0.1.0",
  "pluginApiVersion": "0.1.0",
  "category": "generator",
  "description": "Triangle, square and sawtooth oscillators for the ANAE editor.",
  "backendIds": [
    "webaudio"
  ],
  "realtime": true,
  "offline": true,
  "modules": [
    {
      "id": "anae.triangle",
      "version": "0.1.0",
      "description": "Triangle oscillator with a soft, odd-harmonic tone.",
      "inputs": [],
      "outputs": [
        {
          "id": "audioOut",
          "kind": "audio"
        }
      ],
      "parameters": [
        {
          "id": "frequency",
          "description": "Pitch",
          "unit": "Hz",
          "minimum": 20,
          "maximum": 8000,
          "default": 440,
          "automatable": true
        }
      ]
    },
    {
      "id": "anae.square",
      "version": "0.1.0",
      "description": "Square oscillator with a bright, hollow odd-harmonic tone.",
      "inputs": [],
      "outputs": [
        {
          "id": "audioOut",
          "kind": "audio"
        }
      ],
      "parameters": [
        {
          "id": "frequency",
          "description": "Pitch",
          "unit": "Hz",
          "minimum": 20,
          "maximum": 8000,
          "default": 440,
          "automatable": true
        }
      ]
    },
    {
      "id": "anae.sawtooth",
      "version": "0.1.0",
      "description": "Sawtooth oscillator with a bright, full harmonic series.",
      "inputs": [],
      "outputs": [
        {
          "id": "audioOut",
          "kind": "audio"
        }
      ],
      "parameters": [
        {
          "id": "frequency",
          "description": "Pitch",
          "unit": "Hz",
          "minimum": 20,
          "maximum": 8000,
          "default": 440,
          "automatable": true
        }
      ]
    }
  ]
}];

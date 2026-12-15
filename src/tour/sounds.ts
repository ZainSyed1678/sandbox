// The tour's sounds. Three are recordings in public/tour; the rest are short enough to be sums, worked out when the page opens.
// They run on their own clock, which stops with the tour: pausing holds a sound where it is.

/** A sound as a formula: its length, and the signal (-1..1) at `t` seconds. `noise` is soft random hiss, new for every sample. */
interface Sum { seconds: number; at: (t: number, noise: number) => number }

const wave = (hz: number, t: number) => Math.sin(2 * Math.PI * hz * t);
/** A struck note: it starts at `from`, rings with an overtone and dies away. */
const note = (hz: number, t: number, from: number, fade: number) =>
  t < from ? 0 : (wave(hz, t - from) + 0.3 * wave(hz * 2, t - from)) * Math.min(1, (t - from) * 250) * Math.exp(-(t - from) * fade);
/** A tone sliding between two pitches over `seconds`. */
const slide = (from: number, to: number, seconds: number, t: number) => wave(from + ((to - from) * t) / (2 * seconds), t);

export const SUMS = {
  /** A part landing on the pad: a low thud with a little grit. */
  // Thump at most 0.7 plus hiss at most 0.3, so the random hiss can never push it past 1. LEVEL makes up the loudness.
  drop: { seconds: 0.3, at: (t, noise) => 0.7 * wave(70 + 45 * Math.exp(-t * 30), t) * Math.exp(-t * 18) + 0.3 * noise * Math.exp(-t * 70) },
  /** The pen drawing a connection. */
  pen: { seconds: 1, at: (t, noise) => noise * (0.6 + 0.35 * wave(7, t)) },
  /** A connection made: two quick notes, going up. */
  join: { seconds: 0.35, at: (t) => 0.4 * (note(660, t, 0, 22) + note(990, t, 0.07, 18)) },
  /** A typed character, and a notch of the Users slider. */
  key: { seconds: 0.06, at: (t, noise) => 0.7 * noise * Math.exp(-t * 160) + 0.3 * wave(1500, t) * Math.exp(-t * 130) },
  /** The primary dying, and coming back. */
  down: { seconds: 0.6, at: (t) => 0.6 * slide(330, 60, 0.6, t) * Math.min(1, t * 100) * Math.sin(Math.PI * (1 - t / 0.6) / 2) },
  up: { seconds: 0.6, at: (t) => 0.3 * (note(392, t, 0, 10) + note(523, t, 0.09, 10) + note(784, t, 0.18, 10)) },
  /** A request reaching a card. */
  hop: { seconds: 0.4, at: (t) => 0.5 * note(523, t, 0, 14) },
  /** Her wave. */
  hello: { seconds: 0.9, at: (t) => 0.3 * (note(784, t, 0, 8) + note(1047, t, 0.16, 8) + note(1319, t, 0.32, 8)) },
} satisfies Record<string, Sum>;

const RECORDED = ["whoosh", "stone", "click"] as const;
export type SoundName = keyof typeof SUMS | (typeof RECORDED)[number];

/** How loud each is, so that the ones heard most stay in the background. */
const LEVEL: Record<SoundName, number> = {
  whoosh: 0.35, stone: 0.45, click: 0.6, drop: 0.8, pen: 0.25, join: 0.35, key: 0.35, down: 0.45, up: 0.4, hop: 0.35, hello: 0.4,
};

export function samplesOf(sum: Sum, rate: number): Float32Array<ArrayBuffer> {
  let noise = 0;
  return Float32Array.from({ length: Math.round(sum.seconds * rate) }, (_, i) => {
    noise += (Math.random() * 2 - 1 - noise) * 0.35;
    return sum.at(i / rate, noise);
  });
}

export interface Play {
  /** How long the movement takes. A whoosh is stretched to it, so a longer one is slower and deeper; anything else is faded out at its end. */
  ms?: number;
  /** 0..1 of the sound's own level. */
  gain?: number;
  /** 2 is an octave up. */
  pitch?: number;
}

export function createSounds() {
  const audio = new AudioContext();
  const buffers = new Map<SoundName, AudioBuffer>();
  const sounding = new Set<AudioBufferSourceNode>();
  let on = false;

  for (const [name, sum] of Object.entries(SUMS) as [SoundName, Sum][]) {
    const samples = samplesOf(sum, audio.sampleRate);
    const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
    buffer.copyToChannel(samples, 0);
    buffers.set(name, buffer);
  }
  for (const name of RECORDED) {
    fetch(`/tour/${name}.mp3`)
      .then((r) => r.arrayBuffer())
      .then((data) => audio.decodeAudioData(data))
      .then((buffer) => buffers.set(name, buffer))
      .catch(() => {}); // the tour works without it
  }

  const sync = () => {
    if (audio.state !== "closed") void (on ? audio.resume() : audio.suspend()).catch(() => {});
  };
  // A browser may keep a page silent until the reader first clicks or presses a key.
  window.addEventListener("click", sync);
  window.addEventListener("keydown", sync);

  return {
    play(name: SoundName, { ms, gain = 1, pitch = 1 }: Play = {}) {
      const buffer = buffers.get(name);
      if (!buffer || audio.state !== "running") return; // else it would wait, and sound later with all the others
      const source = audio.createBufferSource();
      const level = audio.createGain();
      source.buffer = buffer;
      source.playbackRate.value = name === "whoosh" && ms ? (buffer.duration * 1000) / ms : pitch;
      level.gain.value = LEVEL[name] * gain;
      source.connect(level).connect(audio.destination);
      sounding.add(source);
      source.onended = () => sounding.delete(source);
      source.start();
      if (name === "whoosh" || !ms) return;
      const now = audio.currentTime;
      const end = now + ms / 1000;
      source.loop = true;
      level.gain.setValueAtTime(0, now);
      level.gain.linearRampToValueAtTime(LEVEL[name] * gain, now + 0.05);
      level.gain.setValueAtTime(LEVEL[name] * gain, end - 0.08);
      level.gain.linearRampToValueAtTime(0, end);
      source.stop(end);
    },
    /** Follow the tour: on while it plays. */
    run(playing: boolean) {
      on = playing;
      sync();
    },
    /** Silence what is sounding, for a jump. */
    cut() {
      for (const source of sounding) source.stop();
      sounding.clear();
    },
    close() {
      window.removeEventListener("click", sync);
      window.removeEventListener("keydown", sync);
      void audio.close();
    },
  };
}

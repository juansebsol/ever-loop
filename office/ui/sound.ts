import { useEffect, useRef, useState } from "react";

/** Plays one thing at a time. `hears` says which one, also while it is still on its way. */
export function usePlayer(onProblem: (problem: string | null) => void) {
  const playing = useRef<AudioContext | null>(null);
  const [hears, setHears] = useState<string | null>(null);
  const stop = () => {
    void playing.current?.close();
    playing.current = null;
  };
  useEffect(() => stop, []);

  const play = async (id: string, load: () => Promise<ArrayBuffer>) => {
    stop();
    // Made in the click, or the browser keeps it silent.
    const audio = (playing.current = new AudioContext());
    setHears(id);
    onProblem(null);
    try {
      const sound = await load();
      if (playing.current !== audio) return;
      const source = new AudioBufferSourceNode(audio, { buffer: await audio.decodeAudioData(sound) });
      source.connect(audio.destination);
      source.onended = () => {
        if (playing.current !== audio) return;
        stop();
        setHears(null);
      };
      source.start();
    } catch (e) {
      if (playing.current !== audio) return;
      stop();
      setHears(null);
      onProblem((e as Error).message);
    }
  };
  return { hears, play };
}

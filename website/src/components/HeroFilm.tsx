"use client";

import { useEffect, useRef, useState } from "react";

type Props = { label: string; play: string; pause: string };

/**
 * The brand film, silent and looping, in place of a hero photograph.
 * It starts only after hydration, and not at all for visitors who ask for
 * reduced motion or to save data: they see the still and can press play.
 */
export function HeroFilm({ label, play, pause }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (reduce || saveData) return;
    v.play().catch(() => {});
    // Stop decoding while the film is off screen.
    const io = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      if (entry.isIntersecting) {
        if (v.dataset.userPaused !== "true") v.play().catch(() => {});
      } else v.pause();
    });
    io.observe(v);
    return () => io.disconnect();
  }, []);

  function toggle() {
    const v = ref.current;
    if (!v) return;
    if (v.paused) {
      v.dataset.userPaused = "false";
      v.play().catch(() => {});
    } else {
      v.dataset.userPaused = "true";
      v.pause();
    }
  }

  return (
    <>
      <video
        ref={ref}
        className="film"
        muted
        loop
        playsInline
        preload="metadata"
        poster="/video/come-film-poster.jpg"
        aria-label={label}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        disablePictureInPicture
      >
        <source src="/video/come-film-540.mp4" type="video/mp4" media="(max-width: 900px)" />
        <source src="/video/come-film-720.mp4" type="video/mp4" />
      </video>
      <button type="button" className="photo-label film-toggle" onClick={toggle} aria-pressed={!playing}>
        {playing ? pause : play}
      </button>
    </>
  );
}

"use strict";

// A stuttering "lag" beep as the bag lands on the portrait. Browsers keep a page silent until the
// visitor has clicked or tapped it, so clicking the picture drops the bag again, with the beep.
{
  const portrait = document.querySelector(".portrait");
  const moves = portrait.getAnimations({ subtree: true });
  const LANDS = 0.3; // seconds into the drop
  let audio;

  const unlock = () => {
    audio ??= new AudioContext();
    return audio.resume();
  };
  for (const type of ["click", "touchend", "keydown"]) addEventListener(type, unlock, { once: true, capture: true });

  async function beep() {
    const asked = performance.now();
    await unlock();
    if (performance.now() - asked > 250) return; // sound was blocked until now, and the moment has passed
    const start = audio.currentTime + LANDS;
    const tone = new OscillatorNode(audio, { type: "square", frequency: 740 });
    const volume = new GainNode(audio, { gain: 0 });
    tone.connect(volume).connect(audio.destination);
    // [begins, lasts, pitch]: one beep that catches, repeats and sags
    for (const [at, length, pitch] of [[0, .07, 740], [.1, .035, 740], [.16, .035, 740], [.22, .035, 740], [.29, .16, 520]]) {
      tone.frequency.setValueAtTime(pitch, start + at);
      volume.gain.setValueAtTime(.05, start + at);
      volume.gain.setValueAtTime(0, start + at + length);
    }
    tone.start(start);
    tone.stop(start + .5);
  }

  portrait.addEventListener("animationstart", (event) => {
    if (event.target.classList.contains("bag")) beep().catch(() => {}); // the picture works without sound
  });
  portrait.addEventListener("click", () => {
    for (const move of moves) {
      move.cancel();
      move.play();
      move.currentTime = move.effect.getTiming().delay; // skip the wait
    }
  });
}

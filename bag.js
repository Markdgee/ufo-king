"use strict";

// One short beep as the bag lands on the portrait. Browsers keep a page silent until the
// visitor has clicked or tapped it, so clicking the picture drops the bag again, with the beep.
{
  const portrait = document.querySelector(".portrait");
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
    tone.connect(new GainNode(audio, { gain: .05 })).connect(audio.destination);
    tone.start(start);
    tone.stop(start + .12);
  }

  portrait.addEventListener("animationstart", (event) => {
    if (event.target.classList.contains("bag")) beep().catch(() => {}); // the picture works without sound
  });
  // Once the bag is on it stays on, also when the panel is hidden and shown again.
  portrait.addEventListener("animationend", (event) => {
    if (event.target.classList.contains("bag")) portrait.className = "portrait bagged";
  });
  portrait.addEventListener("click", () => {
    portrait.className = "portrait bagged";
    void portrait.offsetWidth; // lets the browser see the pause, so the drop starts over
    portrait.className = "portrait again";
  });
}

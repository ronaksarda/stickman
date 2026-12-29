// Runs next to the sound card, away from the page: it only cuts the sound into pieces of 512 samples and hands them over.
// It is plain JavaScript in its own file, because the browser loads this kind of program (an "audio worklet") by itself.
registerProcessor(
  'mic',
  class extends AudioWorkletProcessor {
    piece = new Float32Array(512);
    n = 0;
    on = true;
    constructor() {
      super();
      this.port.onmessage = () => (this.on = false); // this recording is over: the browser may throw it away
    }
    process([[sound]]) {
      for (const v of sound ?? []) {
        this.piece[this.n++] = v;
        if (this.n === 512) {
          this.port.postMessage(this.piece);
          this.n = 0;
        }
      }
      return this.on;
    }
  },
);

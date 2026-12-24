// Mikrofon: geht erst beim Drücken auf und nach kurzer Pause wieder zu (Steuerung in app.js).
// Ohne Echounterdrückung: Mit ihr schaltet Chrome auf Android in den Telefonie-Modus,
// dann wandert laufende Musik vom Bluetooth-Kopfhörer auf den Lautsprecher.
// Liefert Blöcke mit der Abtastrate des Geräts an `sink`.
export class Mic extends EventTarget {
  state = 'off'; // off, opening, on, denied
  sink = null;
  #ctx; #stream; #source; #node;
  #run = 0; // zählt jedes Öffnen und Schließen, damit ein überholtes Öffnen sich selbst verwirft

  get sampleRate() { return this.#ctx?.sampleRate ?? 48000; }

  #set(state) {
    if (state === this.state) return;
    this.state = state;
    this.dispatchEvent(new Event('state'));
  }

  async permission() {
    try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'unknown'; }
  }

  // Muss aus einer Berührung heraus aufgerufen werden, sonst sperren iOS und Chrome den Ton
  resume() { return this.#ctx?.resume().catch(() => {}); }

  async open() {
    if (this.state === 'on' || this.state === 'opening') return;
    const run = ++this.#run;
    this.#set('opening');
    let stream;
    try {
      this.#ctx ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
      this.#ctx.resume().catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (err) {
      if (run !== this.#run) return;
      this.#set(err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'denied' : 'off');
      return;
    }
    // Inzwischen geschlossen (App gewechselt): Mikrofon sofort wieder freigeben
    if (run !== this.#run) { stream.getTracks().forEach((t) => t.stop()); return; }
    this.#stream = stream;
    this.#source = this.#ctx.createMediaStreamSource(this.#stream);
    this.#node = this.#ctx.createScriptProcessor(4096, 1, 1);
    this.#node.onaudioprocess = (e) => this.sink?.(new Float32Array(e.inputBuffer.getChannelData(0)));
    this.#source.connect(this.#node);
    this.#node.connect(this.#ctx.destination);
    // iOS beendet das Mikrofon, wenn die App im Hintergrund war oder ein Anruf kommt
    this.#stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (this.#stream === stream) this.close(); });
    this.#set('on');
  }

  // Nach einer Ablehnung wieder erlaubt: die nächste Aufnahme darf es versuchen
  clearDenied() { if (this.state === 'denied') this.#set('off'); }

  close() {
    this.#run++;
    this.sink = null;
    this.#stream?.getTracks().forEach((t) => t.stop());
    this.#source?.disconnect();
    this.#node?.disconnect();
    if (this.#node) this.#node.onaudioprocess = null;
    this.#stream = this.#source = this.#node = undefined;
    // Ohne laufenden Ton gibt Android die Audioausgabe ganz frei
    this.#ctx?.suspend().catch(() => {});
    if (this.state !== 'denied') this.#set('off');
  }
}

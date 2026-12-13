/**
 * Cross-Device Audio Alert Engine — AfriCab Live Alerts
 *
 * Uses a dual playback architecture designed for maximum reliability across
 * Windows/macOS desktop browsers, Android Chrome, and iOS Safari/PWA:
 *
 *  1. Primary: Pre-synthesized 16-bit PCM WAV data URIs played via HTMLAudioElement.
 *     - Deterministic Promise rejection (`NotAllowedError`) if browser autoplay hasn't
 *       been unlocked yet, allowing UI to immediately warn + replay on first tap.
 *     - Routes cleanly through mobile speakers, iOS media volume, and Bluetooth.
 *  2. Secondary / Fallback: Web Audio API (`AudioContext`) oscillator synthesizer
 *     (resumed before scheduling tones so notes are never lost in a suspended timeline).
 */

export type AlertSoundKind =
    | "DRIVER_REQUEST"
    | "ADMIN_REQUEST"
    | "ACCEPTED"
    | "CUSTOMER_DRIVER_ARRIVED"
    | "CUSTOMER_DROPOFF_ARRIVED"
    | "CANCELLED"
    | "SOS";

interface ToneSegment {
    freq1: number;
    freq2?: number;
    durationSec: number;
    gapAfterSec?: number;
    gain?: number;
}

const PCM_SAMPLE_RATE = 22050;

function encodeBase64(bytes: Uint8Array): string {
    if (typeof btoa === "function") {
        let bin = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
    }
    return Buffer.from(bytes).toString("base64");
}

/** Builds a valid 16-bit mono PCM WAV data URI from tone segments. */
function buildWavDataUri(segments: ToneSegment[]): string {
    const totalSec = segments.reduce(
        (acc, s) => acc + s.durationSec + (s.gapAfterSec ?? 0),
        0
    );
    const totalSamples = Math.max(1, Math.floor(totalSec * PCM_SAMPLE_RATE));
    const dataByteLength = totalSamples * 2;
    const buffer = new ArrayBuffer(44 + dataByteLength);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) {
            view.setUint8(offset + i, str.charCodeAt(i));
        }
    };

    // RIFF header
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + dataByteLength, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, PCM_SAMPLE_RATE, true);
    view.setUint32(28, PCM_SAMPLE_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, dataByteLength, true);

    let cursorSample = 0;
    for (const seg of segments) {
        const toneSamples = Math.floor(seg.durationSec * PCM_SAMPLE_RATE);
        const gapSamples = Math.floor((seg.gapAfterSec ?? 0) * PCM_SAMPLE_RATE);
        const amp = Math.min(0.92, seg.gain ?? 0.65);

        for (let i = 0; i < toneSamples && cursorSample + i < totalSamples; i++) {
            const t = i / PCM_SAMPLE_RATE;
            const attack = Math.min(1, i / (0.012 * PCM_SAMPLE_RATE));
            const decay = Math.min(1, (toneSamples - i) / (0.04 * PCM_SAMPLE_RATE));
            const env = attack * decay;

            let sampleVal = Math.sin(2 * Math.PI * seg.freq1 * t);
            if (seg.freq2) {
                sampleVal = 0.62 * sampleVal + 0.38 * Math.sin(2 * Math.PI * seg.freq2 * t);
            }
            const pcm = Math.max(-32767, Math.min(32767, Math.round(sampleVal * env * amp * 32767)));
            view.setInt16(44 + (cursorSample + i) * 2, pcm, true);
        }
        cursorSample += toneSamples + gapSamples;
    }

    return `data:audio/wav;base64,${encodeBase64(new Uint8Array(buffer))}`;
}

let cachedWavUrls: Partial<Record<AlertSoundKind | "SILENT", string>> = {};

function getWavUrl(kind: AlertSoundKind | "SILENT"): string {
    const existing = cachedWavUrls[kind];
    if (existing) return existing;

    let url: string;
    switch (kind) {
        case "SILENT":
            url = buildWavDataUri([{ freq1: 440, durationSec: 0.03, gain: 0 }]);
            break;
        case "DRIVER_REQUEST":
            url = buildWavDataUri([
                { freq1: 880, freq2: 1174.66, durationSec: 0.24, gapAfterSec: 0.05, gain: 0.85 },
                { freq1: 987.77, freq2: 1318.51, durationSec: 0.24, gapAfterSec: 0.05, gain: 0.85 },
                { freq1: 1046.5, freq2: 1396.91, durationSec: 0.42, gapAfterSec: 0.05, gain: 0.9 },
            ]);
            break;
        case "ADMIN_REQUEST":
            url = buildWavDataUri([
                { freq1: 587.33, freq2: 1174.66, durationSec: 0.2, gapAfterSec: 0.04, gain: 0.8 },
                { freq1: 783.99, freq2: 1567.98, durationSec: 0.2, gapAfterSec: 0.04, gain: 0.8 },
                { freq1: 880.0, freq2: 1760.0, durationSec: 0.38, gapAfterSec: 0.04, gain: 0.88 },
            ]);
            break;
        case "ACCEPTED":
            url = buildWavDataUri([
                { freq1: 523.25, durationSec: 0.14, gapAfterSec: 0.02, gain: 0.65 },
                { freq1: 659.25, durationSec: 0.14, gapAfterSec: 0.02, gain: 0.65 },
                { freq1: 783.99, durationSec: 0.28, gapAfterSec: 0.02, gain: 0.7 },
            ]);
            break;
        case "CUSTOMER_DRIVER_ARRIVED":
            url = buildWavDataUri([
                { freq1: 659.25, freq2: 1318.51, durationSec: 0.18, gapAfterSec: 0.04, gain: 0.85 },
                { freq1: 880.0, freq2: 1318.51, durationSec: 0.18, gapAfterSec: 0.04, gain: 0.85 },
                { freq1: 1046.5, freq2: 1567.98, durationSec: 0.36, gapAfterSec: 0.04, gain: 0.9 },
            ]);
            break;
        case "CUSTOMER_DROPOFF_ARRIVED":
            url = buildWavDataUri([
                { freq1: 523.25, freq2: 1046.5, durationSec: 0.15, gapAfterSec: 0.03, gain: 0.82 },
                { freq1: 659.25, freq2: 1318.51, durationSec: 0.15, gapAfterSec: 0.03, gain: 0.85 },
                { freq1: 783.99, freq2: 1567.98, durationSec: 0.16, gapAfterSec: 0.03, gain: 0.86 },
                { freq1: 1046.5, freq2: 1567.98, durationSec: 0.42, gapAfterSec: 0.04, gain: 0.92 },
            ]);
            break;
        case "CANCELLED":
            url = buildWavDataUri([
                { freq1: 550, durationSec: 0.16, gapAfterSec: 0.03, gain: 0.72 },
                { freq1: 380, durationSec: 0.16, gapAfterSec: 0.03, gain: 0.72 },
                { freq1: 240, durationSec: 0.28, gapAfterSec: 0.02, gain: 0.75 },
            ]);
            break;
        case "SOS":
            url = buildWavDataUri([
                { freq1: 960, durationSec: 0.16, gain: 0.9 },
                { freq1: 770, durationSec: 0.16, gain: 0.9 },
                { freq1: 960, durationSec: 0.16, gain: 0.9 },
                { freq1: 770, durationSec: 0.16, gain: 0.9 },
                { freq1: 960, durationSec: 0.16, gain: 0.9 },
                { freq1: 770, durationSec: 0.22, gain: 0.9 },
            ]);
            break;
    }

    cachedWavUrls[kind] = url;
    return url;
}

let sharedAudioCtx: AudioContext | null = null;
let primaryHtmlAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let blockedSoundKind: AlertSoundKind | null = null;
let autoUnlockBound = false;
const unlockListeners = new Set<(unlocked: boolean) => void>();
const blockedListeners = new Set<(kind: AlertSoundKind | null) => void>();

function notifyUnlockListeners() {
    for (const cb of unlockListeners) {
        try {
            cb(audioUnlocked);
        } catch {}
    }
}

function notifyBlockedListeners() {
    for (const cb of blockedListeners) {
        try {
            cb(blockedSoundKind);
        } catch {}
    }
}

function markAudioUnlocked() {
    const pending = blockedSoundKind;
    if (!audioUnlocked || blockedSoundKind !== null) {
        audioUnlocked = true;
        blockedSoundKind = null;
        notifyUnlockListeners();
        notifyBlockedListeners();
    }
    if (pending) {
        // Replay missed sound immediately upon user gesture
        setTimeout(() => {
            playAlertSound(pending);
        }, 15);
    }
}

function markAudioBlocked(kind: AlertSoundKind) {
    blockedSoundKind = kind;
    notifyBlockedListeners();
}

function getAudioContextCtor(): typeof AudioContext | null {
    if (typeof window === "undefined") return null;
    return (
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
        null
    );
}

function getOrCreateContext(): AudioContext | null {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    if (!sharedAudioCtx) {
        sharedAudioCtx = new Ctor();
    }
    return sharedAudioCtx;
}

function getOrCreateHtmlAudio(): HTMLAudioElement | null {
    if (typeof window === "undefined" || typeof Audio === "undefined") return null;
    if (!primaryHtmlAudio) {
        const el = new Audio();
        el.preload = "auto";
        (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
        primaryHtmlAudio = el;
    }
    return primaryHtmlAudio;
}

/**
 * Unlocks BOTH HTML5 Audio and Web Audio synchronously inside a user gesture
 * (required by iOS Safari / Android Chrome / Desktop Chrome).
 */
export async function unlockAlertAudio(): Promise<boolean> {
    let unlockedNow = false;

    try {
        const ctx = getOrCreateContext();
        if (ctx) {
            if (ctx.state === "suspended") {
                const resumePromise = ctx.resume();
                // Start 1-sample silent buffer synchronously BEFORE awaiting
                try {
                    const buf = ctx.createBuffer(1, 1, 22050);
                    const src = ctx.createBufferSource();
                    src.buffer = buf;
                    src.connect(ctx.destination);
                    src.start(0);
                } catch {}
                await resumePromise.catch(() => {});
            }
            if (ctx.state === "running") {
                unlockedNow = true;
            }
        }
    } catch {}

    try {
        const el = getOrCreateHtmlAudio();
        if (el) {
            el.src = getWavUrl("SILENT");
            el.volume = 0.01;
            const p = el.play();
            if (p && typeof p.then === "function") {
                await p.then(() => {
                    el.pause();
                    el.currentTime = 0;
                    unlockedNow = true;
                }).catch(() => {});
            }
        }
    } catch {}

    if (unlockedNow) {
        markAudioUnlocked();
    }
    return audioUnlocked;
}

/** Binds global passive gesture listeners so any tap/click on mobile or desktop unlocks audio. */
export function initAudioAutoUnlock(): () => void {
    if (typeof window === "undefined") return () => {};

    const handleGesture = () => {
        // Trigger synchronous Web Audio & HTMLAudio unlock inside user activation
        try {
            const ctx = getOrCreateContext();
            if (ctx && ctx.state === "suspended") {
                try {
                    const buf = ctx.createBuffer(1, 1, 22050);
                    const src = ctx.createBufferSource();
                    src.buffer = buf;
                    src.connect(ctx.destination);
                    src.start(0);
                } catch {}
                ctx.resume().then(() => {
                    if (ctx.state === "running") markAudioUnlocked();
                }).catch(() => {});
            } else if (ctx?.state === "running") {
                markAudioUnlocked();
            }
        } catch {}

        try {
            const el = getOrCreateHtmlAudio();
            if (el && !audioUnlocked) {
                el.src = getWavUrl("SILENT");
                el.volume = 0.01;
                el.play()?.then(() => {
                    el.pause();
                    el.currentTime = 0;
                    markAudioUnlocked();
                }).catch(() => {});
            }
        } catch {}
    };

    if (!autoUnlockBound) {
        autoUnlockBound = true;
        window.addEventListener("pointerdown", handleGesture, true);
        window.addEventListener("touchstart", handleGesture, true);
        window.addEventListener("keydown", handleGesture, true);
        window.addEventListener("click", handleGesture, true);
    }

    return () => {
        if (autoUnlockBound) {
            window.removeEventListener("pointerdown", handleGesture, true);
            window.removeEventListener("touchstart", handleGesture, true);
            window.removeEventListener("keydown", handleGesture, true);
            window.removeEventListener("click", handleGesture, true);
            autoUnlockBound = false;
        }
    };
}

export function isAlertAudioUnlocked(): boolean {
    if (sharedAudioCtx?.state === "running") {
        audioUnlocked = true;
    }
    return audioUnlocked;
}

export function subscribeAlertAudioState(cb: (unlocked: boolean) => void): () => void {
    unlockListeners.add(cb);
    cb(isAlertAudioUnlocked());
    return () => {
        unlockListeners.delete(cb);
    };
}

export function subscribeAlertBlocked(cb: (kind: AlertSoundKind | null) => void): () => void {
    blockedListeners.add(cb);
    cb(blockedSoundKind);
    return () => {
        blockedListeners.delete(cb);
    };
}

function scheduleTone(
    ctx: AudioContext,
    freq: number,
    startOffset: number,
    duration: number,
    peakGain: number,
    wave: OscillatorType = "sine"
) {
    const start = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = wave;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(peakGain, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.005, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + duration);
}

function triggerVibration(pattern: number[]) {
    try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(pattern);
        }
    } catch {}
}

function playWebAudioSynthesized(kind: AlertSoundKind): boolean {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;

        const playNow = () => {
            if (kind === "DRIVER_REQUEST") {
                scheduleTone(ctx, 880.0, 0.0, 0.28, 0.48, "sine");
                scheduleTone(ctx, 1174.66, 0.0, 0.28, 0.3, "triangle");
                scheduleTone(ctx, 987.77, 0.3, 0.28, 0.48, "sine");
                scheduleTone(ctx, 1318.51, 0.3, 0.28, 0.3, "triangle");
                scheduleTone(ctx, 1046.5, 0.6, 0.42, 0.52, "sine");
                scheduleTone(ctx, 1396.91, 0.6, 0.42, 0.32, "triangle");
            } else if (kind === "ADMIN_REQUEST") {
                scheduleTone(ctx, 587.33, 0.0, 0.24, 0.45, "sine");
                scheduleTone(ctx, 1174.66, 0.0, 0.24, 0.25, "triangle");
                scheduleTone(ctx, 783.99, 0.16, 0.26, 0.45, "sine");
                scheduleTone(ctx, 1567.98, 0.16, 0.26, 0.25, "triangle");
                scheduleTone(ctx, 880.0, 0.32, 0.42, 0.48, "sine");
                scheduleTone(ctx, 1760.0, 0.32, 0.42, 0.28, "triangle");
            } else if (kind === "ACCEPTED") {
                scheduleTone(ctx, 523.25, 0.0, 0.18, 0.35, "sine");
                scheduleTone(ctx, 659.25, 0.12, 0.18, 0.35, "sine");
                scheduleTone(ctx, 783.99, 0.24, 0.32, 0.38, "sine");
            } else if (kind === "CUSTOMER_DRIVER_ARRIVED") {
                scheduleTone(ctx, 659.25, 0.0, 0.2, 0.45, "sine");
                scheduleTone(ctx, 1318.51, 0.0, 0.2, 0.22, "triangle");
                scheduleTone(ctx, 880.0, 0.21, 0.2, 0.45, "sine");
                scheduleTone(ctx, 1318.51, 0.21, 0.2, 0.24, "triangle");
                scheduleTone(ctx, 1046.5, 0.42, 0.38, 0.5, "sine");
                scheduleTone(ctx, 1567.98, 0.42, 0.38, 0.28, "triangle");
            } else if (kind === "CUSTOMER_DROPOFF_ARRIVED") {
                scheduleTone(ctx, 523.25, 0.0, 0.16, 0.42, "sine");
                scheduleTone(ctx, 659.25, 0.16, 0.16, 0.44, "sine");
                scheduleTone(ctx, 783.99, 0.32, 0.18, 0.46, "sine");
                scheduleTone(ctx, 1046.5, 0.5, 0.44, 0.52, "sine");
                scheduleTone(ctx, 1567.98, 0.5, 0.44, 0.26, "triangle");
            } else if (kind === "CANCELLED") {
                const now = ctx.currentTime;
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sawtooth";
                osc.frequency.setValueAtTime(550, now);
                osc.frequency.setValueAtTime(380, now + 0.15);
                osc.frequency.setValueAtTime(240, now + 0.3);
                gain.gain.setValueAtTime(0.35, now);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 0.55);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now);
                osc.stop(now + 0.55);
            } else {
                const now = ctx.currentTime;
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sawtooth";
                for (let i = 0; i < 4; i++) {
                    osc.frequency.setValueAtTime(960, now + i * 0.3);
                    osc.frequency.setValueAtTime(770, now + i * 0.3 + 0.15);
                }
                gain.gain.setValueAtTime(0, now);
                gain.gain.linearRampToValueAtTime(0.5, now + 0.05);
                gain.gain.setValueAtTime(0.5, now + 1.1);
                gain.gain.exponentialRampToValueAtTime(0.01, now + 1.3);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now);
                osc.stop(now + 1.3);
            }
        };

        if (ctx.state === "running") {
            playNow();
            markAudioUnlocked();
            return true;
        }

        if (ctx.state === "suspended") {
            ctx.resume()
                .then(() => {
                    if (ctx.state === "running") {
                        playNow();
                        markAudioUnlocked();
                    } else {
                        markAudioBlocked(kind);
                    }
                })
                .catch(() => {
                    markAudioBlocked(kind);
                });
            return false;
        }

        return false;
    } catch {
        return false;
    }
}

export function playDriverRequestRing(): boolean {
    return playAlertSound("DRIVER_REQUEST");
}

export function playAdminRequestChime(): boolean {
    return playAlertSound("ADMIN_REQUEST");
}

export function playAcceptedChime(): boolean {
    return playAlertSound("ACCEPTED");
}

export function playCustomerDriverArrivedSound(): boolean {
    return playAlertSound("CUSTOMER_DRIVER_ARRIVED");
}

export function playCustomerDropoffArrivedSound(): boolean {
    return playAlertSound("CUSTOMER_DROPOFF_ARRIVED");
}

export function playCancelAlertSound(): boolean {
    return playAlertSound("CANCELLED");
}

export function playSosSirenSound(): boolean {
    return playAlertSound("SOS");
}

export function playAlertSound(kind: AlertSoundKind): boolean {
    if (kind === "DRIVER_REQUEST") {
        triggerVibration([400, 120, 400, 120, 600]);
    } else if (kind === "ADMIN_REQUEST") {
        triggerVibration([250, 100, 250]);
    } else if (kind === "CUSTOMER_DRIVER_ARRIVED") {
        triggerVibration([300, 110, 300, 110, 400]);
    } else if (kind === "CUSTOMER_DROPOFF_ARRIVED") {
        triggerVibration([250, 100, 250, 100, 450]);
    } else if (kind === "CANCELLED") {
        triggerVibration([200, 100, 200, 100, 300]);
    } else if (kind === "SOS") {
        triggerVibration([500, 150, 500, 150, 700]);
    }

    // 1. Primary path: HTMLAudioElement PCM WAV (best mobile/desktop autoplay detection & speaker routing)
    const el = getOrCreateHtmlAudio();
    if (el && typeof el.play === "function") {
        try {
            if (typeof el.pause === "function") {
                try {
                    el.pause();
                } catch {}
            }
            el.src = getWavUrl(kind);
            try {
                el.currentTime = 0;
            } catch {}
            el.volume = 1.0;
            const playPromise = el.play();
            if (playPromise && typeof playPromise.then === "function") {
                playPromise
                    .then(() => {
                        markAudioUnlocked();
                    })
                    .catch(() => {
                        // Browser blocked autoplay or threw NotAllowedError; try Web Audio fallback
                        const ok = playWebAudioSynthesized(kind);
                        if (!ok) markAudioBlocked(kind);
                    });
                return true;
            }
        } catch {
            // Fall through to Web Audio synthesizer
        }
    }

    // 2. Fallback / Web Audio API synthesizer (resumed or already running)
    return playWebAudioSynthesized(kind);
}

/** Starts a repeating ring loop and returns a handle that stops ringing when passed to stopAlertRingLoop. */
export function startAlertRingLoop(
    kind: "DRIVER_REQUEST" | "ADMIN_REQUEST",
    intervalMs = 2800
): ReturnType<typeof setInterval> | null {
    playAlertSound(kind);
    if (typeof window === "undefined") return null;
    return setInterval(() => {
        playAlertSound(kind);
    }, intervalMs);
}

export function stopAlertRingLoop(handle: ReturnType<typeof setInterval> | null | undefined): void {
    if (handle) {
        clearInterval(handle);
    }
    if (primaryHtmlAudio) {
        try {
            primaryHtmlAudio.pause();
            primaryHtmlAudio.currentTime = 0;
        } catch {}
    }
    blockedSoundKind = null;
    notifyBlockedListeners();
    try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(0);
        }
    } catch {}
}

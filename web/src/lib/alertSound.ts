/**
 * Cross-Device Web Audio Alert Synthesizer — AfriCab Live Alerts
 *
 * Works across Windows/macOS desktop browsers, Android Chrome, and iOS Safari/PWA:
 *   1. Automatically unlocks AudioContext on the first user interaction
 *      (pointerdown / touchstart / keydown / click) using a silent 1-sample buffer
 *      so background SSE/polling triggers can play sound reliably.
 *   2. Synthesizes loud, distinct multi-pulse chimes using pure Web Audio API
 *      (zero external MP3/CDN dependency or network failure).
 *   3. Provides continuous ring-loop control for unaccepted incoming ride requests.
 */

export type AlertSoundKind =
    | "DRIVER_REQUEST"
    | "ADMIN_REQUEST"
    | "ACCEPTED"
    | "CANCELLED"
    | "SOS";

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let autoUnlockBound = false;
const unlockListeners = new Set<(unlocked: boolean) => void>();

function notifyUnlockListeners() {
    for (const cb of unlockListeners) {
        try {
            cb(audioUnlocked);
        } catch {}
    }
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

/** Plays an inaudible 1-sample buffer to fully unlock WebKit / Chrome audio hardware inside a user gesture. */
export async function unlockAlertAudio(): Promise<boolean> {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;

        if (ctx.state === "suspended") {
            await ctx.resume();
        }

        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);

        if (ctx.state === "running") {
            audioUnlocked = true;
            notifyUnlockListeners();
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

/** Attaches global passive gesture listeners so any tap/click on mobile or desktop unlocks audio. */
export function initAudioAutoUnlock(): () => void {
    if (typeof window === "undefined") return () => {};

    const handleGesture = () => {
        unlockAlertAudio().then((ok) => {
            if (ok && autoUnlockBound) {
                window.removeEventListener("pointerdown", handleGesture, true);
                window.removeEventListener("touchstart", handleGesture, true);
                window.removeEventListener("keydown", handleGesture, true);
                window.removeEventListener("click", handleGesture, true);
                autoUnlockBound = false;
            }
        });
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

/** Loud, unmistakable 3-pulse taxi dispatch ringtone for drivers. */
export function playDriverRequestRing(): boolean {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;
        if (ctx.state === "suspended") {
            ctx.resume().catch(() => {});
        }

        // Pulse 1: A5 + D6
        scheduleTone(ctx, 880.0, 0.0, 0.28, 0.45, "sine");
        scheduleTone(ctx, 1174.66, 0.0, 0.28, 0.28, "triangle");
        // Pulse 2: B5 + E6
        scheduleTone(ctx, 987.77, 0.30, 0.28, 0.45, "sine");
        scheduleTone(ctx, 1318.51, 0.30, 0.28, 0.28, "triangle");
        // Pulse 3: C6 + F6
        scheduleTone(ctx, 1046.5, 0.60, 0.42, 0.5, "sine");
        scheduleTone(ctx, 1396.91, 0.60, 0.42, 0.3, "triangle");

        triggerVibration([400, 120, 400, 120, 600]);
        return true;
    } catch {
        return false;
    }
}

/** Crisp 3-note dispatch chime for Administrators when a customer places a ride request. */
export function playAdminRequestChime(): boolean {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;
        if (ctx.state === "suspended") {
            ctx.resume().catch(() => {});
        }

        // Chime 1: D5 + A5
        scheduleTone(ctx, 587.33, 0.0, 0.24, 0.42, "sine");
        scheduleTone(ctx, 1174.66, 0.0, 0.24, 0.22, "triangle");
        // Chime 2: G5 + D6
        scheduleTone(ctx, 783.99, 0.16, 0.26, 0.42, "sine");
        scheduleTone(ctx, 1567.98, 0.16, 0.26, 0.22, "triangle");
        // Chime 3: A5 + E6
        scheduleTone(ctx, 880.0, 0.32, 0.42, 0.46, "sine");
        scheduleTone(ctx, 1760.0, 0.32, 0.42, 0.24, "triangle");

        triggerVibration([250, 100, 250]);
        return true;
    } catch {
        return false;
    }
}

export function playAcceptedChime(): boolean {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;
        if (ctx.state === "suspended") ctx.resume().catch(() => {});

        scheduleTone(ctx, 523.25, 0.0, 0.18, 0.32, "sine");
        scheduleTone(ctx, 659.25, 0.12, 0.18, 0.32, "sine");
        scheduleTone(ctx, 783.99, 0.24, 0.32, 0.36, "sine");
        return true;
    } catch {
        return false;
    }
}

export function playCancelAlertSound(): boolean {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;
        if (ctx.state === "suspended") ctx.resume().catch(() => {});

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

        triggerVibration([200, 100, 200, 100, 300]);
        return true;
    } catch {
        return false;
    }
}

export function playSosSirenSound(): boolean {
    try {
        const ctx = getOrCreateContext();
        if (!ctx) return false;
        if (ctx.state === "suspended") ctx.resume().catch(() => {});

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

        triggerVibration([500, 150, 500, 150, 700]);
        return true;
    } catch {
        return false;
    }
}

export function playAlertSound(kind: AlertSoundKind): boolean {
    switch (kind) {
        case "DRIVER_REQUEST":
            return playDriverRequestRing();
        case "ADMIN_REQUEST":
            return playAdminRequestChime();
        case "ACCEPTED":
            return playAcceptedChime();
        case "CANCELLED":
            return playCancelAlertSound();
        case "SOS":
            return playSosSirenSound();
    }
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
    try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(0);
        }
    } catch {}
}

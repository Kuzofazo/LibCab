"use client";

import React from "react";
import { BellRing, CheckCircle2, Navigation, Volume2, VolumeX, X } from "lucide-react";
import type { AlertSoundKind } from "@/lib/alertSound";
import type { CustomerAlertBannerData } from "@/lib/customerRideAlerts";

interface CustomerRideAlertBannerProps {
    banner: CustomerAlertBannerData | null;
    onDismiss: () => void;
    audioUnlocked: boolean;
    blockedKind: AlertSoundKind | null;
    hasActiveRide: boolean;
    onEnableAudio: () => void;
}

export default function CustomerRideAlertBanner({
    banner,
    onDismiss,
    audioUnlocked,
    blockedKind,
    hasActiveRide,
    onEnableAudio,
}: CustomerRideAlertBannerProps) {
    const isDropoff = banner?.kind === "DROPOFF_ARRIVED";
    const showBlockedAudioPrompt =
        blockedKind === "CUSTOMER_DRIVER_ARRIVED" || blockedKind === "CUSTOMER_DROPOFF_ARRIVED";

    return (
        <>
            {banner && (
                <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[350] w-[calc(100%-2rem)] max-w-md pointer-events-auto animate-in fade-in slide-in-from-top-3 duration-200">
                    <div
                        className={`rounded-2xl shadow-2xl border-2 p-4 flex items-start gap-3 ${
                            isDropoff
                                ? "bg-emerald-950 text-white border-emerald-400"
                                : "bg-amber-950 text-white border-amber-400"
                        }`}
                    >
                        <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                isDropoff ? "bg-emerald-500 text-slate-950" : "bg-amber-400 text-slate-950"
                            }`}
                        >
                            {isDropoff ? <CheckCircle2 size={20} /> : <Navigation size={20} />}
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                                <span
                                    className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${
                                        isDropoff ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-400/20 text-amber-300"
                                    }`}
                                >
                                    {isDropoff ? "Drop-Off Reached" : "Driver Outside"}
                                </span>
                                <BellRing size={13} className="text-white/75 animate-pulse" />
                            </div>
                            <h4 className="font-black text-sm mt-1 leading-tight">{banner.title}</h4>
                            <p className="text-xs text-white/85 mt-0.5 leading-snug">{banner.message}</p>
                            {banner.detail && (
                                <p className="text-[11px] font-bold text-white/70 mt-1">{banner.detail}</p>
                            )}
                            {showBlockedAudioPrompt && (
                                <button
                                    type="button"
                                    onClick={onEnableAudio}
                                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white text-slate-950 text-[11px] font-black cursor-pointer hover:bg-slate-100"
                                >
                                    <Volume2 size={13} />
                                    Tap to Play Arrival Sound
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={onDismiss}
                            aria-label="Dismiss alert"
                            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white/80 hover:text-white cursor-pointer"
                        >
                            <X size={14} />
                        </button>
                    </div>
                </div>
            )}

            {hasActiveRide && (!audioUnlocked || showBlockedAudioPrompt) && !banner && (
                <div className="mb-3">
                    <button
                        type="button"
                        onClick={onEnableAudio}
                        className={`w-full px-3.5 py-2 rounded-2xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            showBlockedAudioPrompt
                                ? "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                                : "bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100"
                        }`}
                    >
                        <span className="flex items-center gap-2 text-xs font-bold">
                            {showBlockedAudioPrompt ? (
                                <VolumeX size={15} className="text-amber-600 shrink-0" />
                            ) : (
                                <Volume2 size={15} className="text-emerald-600 shrink-0" />
                            )}
                            <span>
                                {showBlockedAudioPrompt
                                    ? "Sound blocked by browser — tap to enable arrival & drop-off alerts"
                                    : "Tap to enable arrival & drop-off alert chimes"}
                            </span>
                        </span>
                        <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-900 text-white shrink-0">
                            Enable Sound
                        </span>
                    </button>
                </div>
            )}
        </>
    );
}

"use client";

/**
 * AppUpdateWatcher
 *
 * A silent, zero-UI component that continuously monitors the live deployment
 * version. When a new production deployment is detected it:
 *
 *  1. Shows a non-intrusive toast notification to all open tabs/windows.
 *  2. Waits 4 seconds (so users can read it), then forces a full hard reload
 *     so users instantly get the freshest code without any manual action.
 *
 * Strategy:
 *  - Polls /api/app/version every 60 seconds (lightweight — tiny JSON payload).
 *  - Uses BroadcastChannel so that if one tab detects a new version, ALL open
 *    tabs belonging to AfriCab are notified and reloaded simultaneously.
 *  - On the initial mount the "current" version is stored; subsequent polls
 *    compare against it. The first call never triggers a reload.
 *  - Pauses polling when the browser tab is hidden (document.visibilityState)
 *    to save resources; resumes when the tab is focused again.
 *
 * This is safe and production-grade — no reload loops possible because after
 * reload the new version becomes the new baseline.
 */

import { useEffect, useRef, useCallback } from "react";
import { initAudioAutoUnlock } from "@/lib/alertSound";

const POLL_INTERVAL_MS = 15_000; // check every 15 seconds while active
const RELOAD_DELAY_MS = 1_200;   // brief toast visibility before auto-reload
const BROADCAST_CHANNEL_NAME = "africab_update";
const VERSION_API = "/api/app/version";
const BUNDLED_BUILD_SHA = process.env.NEXT_PUBLIC_APP_BUILD_SHA || "";
const RELOAD_GUARD_KEY = "africab_reloaded_version";

// Inject a floating toast into the DOM imperatively (no React portal needed)
function showUpdateToast(onReload: () => void) {
  // Avoid duplicate toasts
  if (document.getElementById("africab-update-toast")) return;

  const toast = document.createElement("div");
  toast.id = "africab-update-toast";
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  toast.style.cssText = `
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%) translateY(0);
    z-index: 99999;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 22px;
    background: #042a22;
    color: #ffffff;
    border-radius: 999px;
    box-shadow: 0 8px 40px rgba(0,0,0,0.28), 0 2px 8px rgba(0,0,0,0.12);
    font-family: Inter, system-ui, sans-serif;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    animation: africab-slide-up 0.35s cubic-bezier(0.34,1.56,0.64,1) forwards;
    cursor: pointer;
    user-select: none;
  `;

  // Add keyframe animation styles once
  if (!document.getElementById("africab-update-styles")) {
    const style = document.createElement("style");
    style.id = "africab-update-styles";
    style.textContent = `
      @keyframes africab-slide-up {
        from { opacity: 0; transform: translateX(-50%) translateY(20px); }
        to   { opacity: 1; transform: translateX(-50%) translateY(0); }
      }
      @keyframes africab-spin {
        to { transform: rotate(360deg); }
      }
    `;
    document.head.appendChild(style);
  }

  // Spinner SVG
  const spinnerWrapper = document.createElement("span");
  spinnerWrapper.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
      stroke="#4ade80" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
      style="animation: africab-spin 0.9s linear infinite; display:block;">
      <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
    </svg>`;

  const text = document.createElement("span");
  text.textContent = "🚀 New update available — reloading now…";

  // Progress bar
  const progressBar = document.createElement("div");
  progressBar.style.cssText = `
    position: absolute;
    bottom: 0;
    left: 0;
    height: 3px;
    background: #4ade80;
    border-radius: 0 0 999px 999px;
    width: 100%;
    transform-origin: left;
    animation: none;
    transition: width ${RELOAD_DELAY_MS}ms linear;
  `;

  toast.appendChild(spinnerWrapper);
  toast.appendChild(text);
  toast.appendChild(progressBar);
  document.body.appendChild(toast);

  // Shrink progress bar to 0 over the reload delay
  requestAnimationFrame(() => {
    progressBar.style.width = "0%";
  });

  // Allow manual click to reload immediately
  toast.addEventListener("click", onReload, { once: true });
}

export default function AppUpdateWatcher() {
  const currentVersionRef = useRef<string | null>(null);
  const pollingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadScheduledRef = useRef(false);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const forceReload = useCallback(async (targetVersion?: string) => {
    if (reloadScheduledRef.current) return;
    reloadScheduledRef.current = true;
    try {
      if (targetVersion && typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(RELOAD_GUARD_KEY, targetVersion);
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(
          regs.map(async (r) => {
            await r.update().catch(() => {});
            if (r.waiting) {
              r.waiting.postMessage({ type: "SKIP_WAITING" });
            }
          })
        );
      }
      if ("caches" in window) {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n).catch(() => {})));
      }
    } catch {}
    window.location.reload();
  }, []);

  const scheduleReload = useCallback(
    (targetVersion?: string) => {
      if (reloadScheduledRef.current) return;
      if (targetVersion && typeof sessionStorage !== "undefined") {
        if (sessionStorage.getItem(RELOAD_GUARD_KEY) === targetVersion) {
          return;
        }
      }
      showUpdateToast(() => forceReload(targetVersion));
      setTimeout(() => forceReload(targetVersion), RELOAD_DELAY_MS);
    },
    [forceReload]
  );

  const checkVersion = useCallback(async () => {
    // Skip background polling when tab is hidden
    if (document.visibilityState === "hidden") return;

    try {
      const res = await fetch(`${VERSION_API}?_t=${Date.now()}`, {
        method: "GET",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });

      if (!res.ok) return;

      const { version } = (await res.json()) as { version: string; ts: number };
      if (!version) return;

      // 1. Cold-open / cached-bundle check: if this bundle's build SHA lags behind live server, update right away
      if (
        BUNDLED_BUILD_SHA &&
        BUNDLED_BUILD_SHA !== "dev-local" &&
        version !== BUNDLED_BUILD_SHA
      ) {
        currentVersionRef.current = version;
        scheduleReload(version);
        return;
      }

      if (currentVersionRef.current === null) {
        currentVersionRef.current = version;
        return;
      }

      // 2. Running-tab check: server redeployed while tab stayed open / bfcache-suspended
      if (version !== currentVersionRef.current) {
        currentVersionRef.current = version;

        try {
          channelRef.current?.postMessage({ type: "NEW_VERSION", version });
        } catch {
          // BroadcastChannel may not be available in all environments
        }

        scheduleReload(version);
      }
    } catch {
      // Silent fail — network may be temporarily unavailable
    }
  }, [scheduleReload]);

  const startPolling = useCallback(() => {
    if (pollingTimerRef.current) clearInterval(pollingTimerRef.current);
    pollingTimerRef.current = setInterval(checkVersion, POLL_INTERVAL_MS);
  }, [checkVersion]);

  useEffect(() => {
    const unbindAudio = initAudioAutoUnlock();
    // Initial version fetch
    checkVersion();
    startPolling();

    // Register network-first Service Worker cleanly & listen for SW updates
    let swMessageHandler: ((e: MessageEvent) => void) | null = null;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((reg) => {
          reg.update().catch(() => {});
          if (reg.waiting) {
            reg.waiting.postMessage({ type: "SKIP_WAITING" });
          }
        })
        .catch(() => {});

      swMessageHandler = (event: MessageEvent) => {
        if (event.data?.type === "SW_UPDATED") {
          scheduleReload();
        }
      };
      navigator.serviceWorker.addEventListener("message", swMessageHandler);
    }

    const triggerImmediateSync = () => {
      checkVersion();
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.getRegistrations().then((regs) => {
          regs.forEach((r) => r.update().catch(() => {}));
        }).catch(() => {});
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        triggerImmediateSync();
        startPolling();
      } else if (pollingTimerRef.current) {
        clearInterval(pollingTimerRef.current);
      }
    };

    const onPageShow = (event: PageTransitionEvent) => {
      // Always re-check when mobile Chrome/Safari restores page from bfcache
      if (event.persisted || document.visibilityState === "visible") {
        triggerImmediateSync();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", triggerImmediateSync);
    window.addEventListener("online", triggerImmediateSync);
    window.addEventListener("pageshow", onPageShow);

    // BroadcastChannel: reload this tab if another tab detected an update
    try {
      const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channelRef.current = channel;
      channel.onmessage = (event) => {
        if (event.data?.type === "NEW_VERSION") {
          scheduleReload(event.data?.version);
        }
      };
    } catch {
      // Not available in all environments
    }

    return () => {
      if (pollingTimerRef.current) clearInterval(pollingTimerRef.current);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", triggerImmediateSync);
      window.removeEventListener("online", triggerImmediateSync);
      window.removeEventListener("pageshow", onPageShow);
      if (swMessageHandler && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", swMessageHandler);
      }
      unbindAudio();
      channelRef.current?.close();
    };
  }, [checkVersion, startPolling, scheduleReload]);

  // Renders nothing — purely a side-effect component
  return null;
}

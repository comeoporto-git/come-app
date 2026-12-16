"use client";

import { useEffect, useState } from "react";
import {
  getPushPublicKeyAction, savePushSubscriptionAction, removePushSubscriptionAction, sendTestPushAction,
} from "@/actions/push";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type State = "loading" | "unsupported" | "ios-install" | "denied" | "off" | "on";

/** "Ativar notificações" — asks this phone/browser for permission and registers it. */
export function PushToggle() {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(ios && !standalone ? "ios-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        // Keep the server copy current (keys can rotate).
        await savePushSubscriptionAction(sub.toJSON() as never, navigator.userAgent).catch(() => {});
        setState("on");
      } else setState("off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function enable() {
    setBusy(true);
    setMsg(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const key = await getPushPublicKeyAction();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
      const r = await savePushSubscriptionAction(sub.toJSON() as never, navigator.userAgent);
      if ("error" in r) throw new Error(r.error);
      setState("on");
      await sendTestPushAction();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Não foi possível ativar.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removePushSubscriptionAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading" || state === "unsupported") return null;

  const btn = "text-sm font-semibold px-4 py-2 rounded-xl shadow-sm disabled:opacity-60";
  return (
    <div className="flex flex-col items-end gap-1">
      {state === "on" ? (
        <button type="button" onClick={disable} disabled={busy} className={`${btn} bg-white/15 text-white hover:bg-white/25`}>
          🔔 Notificações ativas
        </button>
      ) : state === "off" ? (
        <button type="button" onClick={enable} disabled={busy} className={`${btn} bg-white text-[#32373c] hover:bg-gray-50`}>
          🔕 Ativar notificações
        </button>
      ) : state === "denied" ? (
        <p className="text-xs text-white/70 max-w-xs text-right">
          As notificações estão bloqueadas neste browser. Permite-as nas definições do site para as ativar.
        </p>
      ) : (
        <p className="text-xs text-white/70 max-w-xs text-right">
          No iPhone, adiciona a app ao ecrã principal (Partilhar → Adicionar ao ecrã principal) e abre-a por lá para ativar notificações.
        </p>
      )}
      {msg ? <p className="text-xs text-red-200">{msg}</p> : null}
    </div>
  );
}

"use client";

export function EnableBankingConnectButton() {
  return (
    <a
      href="/api/enablebanking/connect"
      className="text-xs bg-ink text-white font-semibold px-3 py-1.5 rounded-full hover:bg-port active:scale-95 transition-all"
    >
      + Ligar Conta
    </a>
  );
}

"use client";

import { useState } from "react";

/** 누르면 글을 클립보드에 복사하고 2초 동안 "복사됨"을 보여 준다. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="secondary"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? "복사됨" : label}
    </button>
  );
}

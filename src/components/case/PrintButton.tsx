"use client";

import { Printer } from "lucide-react";

export function PrintButton({ label = "Print / save as PDF" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="btn btn-primary h-[27px] text-[11.5px] print:hidden">
      <Printer className="h-3.5 w-3.5" /> {label}
    </button>
  );
}

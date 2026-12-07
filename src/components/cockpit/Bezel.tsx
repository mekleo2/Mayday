import type { ReactNode } from "react";

export function Bezel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`bezel min-w-0 ${className}`}>{children}</section>;
}

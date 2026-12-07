import type { ModelMark } from "@opendesignbot/core";
import { Cpu as CpuIcon } from "lucide-react";

/** A model maker's mark in its brand color (or the text color), or a generic chip when it has none. */
export function ModelMarkIcon({ mark, className }: { mark?: ModelMark; className?: string }) {
  if (!mark) return <CpuIcon aria-hidden="true" className={className} />;
  return (
    <svg
      aria-hidden="true"
      viewBox={mark.viewBox}
      fill={mark.color ?? "currentColor"}
      className={className}
    >
      {mark.layers && mark.layers.length > 0 ? (
        mark.layers.map((layer, index) => (
          <path
            key={index}
            d={layer.d}
            fill={layer.fill ?? mark.color ?? "currentColor"}
            fillOpacity={layer.opacity}
            fillRule={(layer.evenOdd ?? mark.evenOdd) ? "evenodd" : undefined}
            clipRule={(layer.evenOdd ?? mark.evenOdd) ? "evenodd" : undefined}
          />
        ))
      ) : (
        <path
          d={mark.path}
          fillRule={mark.evenOdd ? "evenodd" : undefined}
          clipRule={mark.evenOdd ? "evenodd" : undefined}
        />
      )}
    </svg>
  );
}

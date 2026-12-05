import { useKitLabels } from "@opendesignbot/ui-web/components/ui/kit-labels";
import { cn } from "@opendesignbot/ui-web/lib/utils";
import { Loader2 } from "lucide-react";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  const labels = useKitLabels();
  return (
    <Loader2
      data-slot="spinner"
      role="status"
      aria-label={labels.loading}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };

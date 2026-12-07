import { useKitLabels } from "@opendesignbot/ui-web/components/ui/kit-labels";
import { cn } from "@opendesignbot/ui-web/lib/utils";
import { LoaderCircle } from "lucide-react";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  const labels = useKitLabels();
  return (
    <LoaderCircle
      data-slot="spinner"
      role="status"
      aria-label={labels.loading}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };

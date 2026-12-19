import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Same-origin download link for CSV export endpoints. */
export function ExportCsvButton({
  href,
  label = "Export CSV",
}: {
  href: string;
  label?: string;
}) {
  return (
    <Button asChild variant="outline" size="sm" className="h-9">
      <a href={href} download>
        <Download className="size-3.5" />
        {label}
      </a>
    </Button>
  );
}

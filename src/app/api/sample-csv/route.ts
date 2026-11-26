import { SAMPLE_CSV } from "@/lib/crm/csv";
export function GET() {
  return new Response(SAMPLE_CSV, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="gtm-import-template.csv"', "cache-control": "no-store" } });
}

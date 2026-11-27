import Link from "next/link";
import { Walkthrough } from "@/components/demo/walkthrough";
import { ProjectChat } from "@/components/demo/project-chat";

export const metadata = { title: "Demo" };
export default function DemoPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-4" data-testid="demo">
      <div className="flex items-center justify-between"><span className="rounded-full bg-subtle px-3 py-1 text-xs text-muted">Demo mode · sample data only · nothing here is real or sent</span><Link href="/" className="text-sm underline">Exit demo</Link></div>
      <Walkthrough />
      <ProjectChat />
    </div>
  );
}

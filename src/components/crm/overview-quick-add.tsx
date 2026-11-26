"use client";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { useQuickAdd } from "./quick-add";
export function OverviewQuickAdd() { const q = useQuickAdd(); return <Button variant="primary" onClick={q.open}><UserPlus className="h-3.5 w-3.5" />Quick add prospect</Button>; }

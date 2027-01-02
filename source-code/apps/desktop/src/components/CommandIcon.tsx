import {
  Archive,
  Ban,
  BookOpen,
  Boxes,
  Brain,
  Check,
  ClipboardList,
  Contrast,
  Download,
  Hammer,
  Info,
  MessagesSquare,
  Pencil,
  Plug,
  Plus,
  Redo2,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Undo2,
  Users,
  Wrench,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cx } from "./ui";

const COMMAND_ICONS: Record<string, LucideIcon> = {
  connect: Plug,
  model: Boxes,
  settings: Settings,
  new: Plus,
  sessions: MessagesSquare,
  delete: Trash2,
  rename: Pencil,
  stop: Square,
  plan: ClipboardList,
  build: Hammer,
  swarm: Users,
  approve: Check,
  reject: X,
  allow: ShieldCheck,
  "allow-session": ShieldCheck,
  deny: Ban,
  compact: Archive,
  undo: Undo2,
  redo: Redo2,
  skills: BookOpen,
  reasoning: Brain,
  details: Wrench,
  theme: Contrast,
  sound: Volume2,
  animations: Sparkles,
  update: Download,
  help: Info,
};

export function commandIcon(name: string): LucideIcon {
  return COMMAND_ICONS[name] ?? Info;
}

export function CommandIcon({ name, size = 15, className }: { name: string; size?: number; className?: string }) {
  const Icon = commandIcon(name);
  return <Icon size={size} className={cx("cmd-icon", className)} aria-hidden="true" />;
}

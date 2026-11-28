import {
  Bot,
  Check,
  LayoutDashboard,
  ListChecks,
  Moon,
  Network,
  ScrollText,
  Sun,
  Wrench,
} from 'lucide-react';

type IconProps = { className?: string };

function iconClass(className?: string): string {
  return className ? `icon ${className}` : 'icon';
}

export function DashboardIcon({ className }: IconProps) {
  return <LayoutDashboard className={iconClass(className)} strokeWidth={1.7} />;
}

export function TasksIcon({ className }: IconProps) {
  return <ListChecks className={iconClass(className)} strokeWidth={1.7} />;
}

export function MemoryIcon({ className }: IconProps) {
  return <Network className={iconClass(className)} strokeWidth={1.7} />;
}

export function AgentIcon({ className }: IconProps) {
  return <Bot className={iconClass(className)} strokeWidth={1.7} />;
}

export function AuditIcon({ className }: IconProps) {
  return <ScrollText className={iconClass(className)} strokeWidth={1.7} />;
}

export function ToolsIcon({ className }: IconProps) {
  return <Wrench className={iconClass(className)} strokeWidth={1.7} />;
}

export function SunIcon() {
  return <Sun className="icon theme-icon-sun" strokeWidth={1.8} />;
}

export function MoonIcon() {
  return <Moon className="icon theme-icon-moon" strokeWidth={1.8} />;
}

export function CheckIcon() {
  return <Check className="icon" strokeWidth={2} />;
}

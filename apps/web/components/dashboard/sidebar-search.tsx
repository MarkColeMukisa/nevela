"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SearchIcon } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

/** One place the search can take you. */
export interface SearchTarget {
  href: string;
  label: string;
  icon: React.ComponentType;
  /** The section it sits in, shown beside it and matched as well as the label. */
  section?: string;
  /** Route handlers and other sites open in a new tab. */
  external?: boolean;
}

/**
 * "Search or jump to…" at the top of the sidebar, and on Ctrl K (⌘K on a Mac) from anywhere in
 * the dashboard: every page the sidebar holds, folded sections and saved views included, by name.
 */
export function SidebarSearch({ groups }: { groups: { heading: string; targets: SearchTarget[] }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mac, setMac] = useState(false);

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((was) => !was);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (target: SearchTarget) => {
    setOpen(false);
    if (target.external) window.open(target.href, "_blank", "noreferrer");
    else router.push(target.href);
  };

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            tooltip={`Search (${mac ? "⌘" : "Ctrl "}K)`}
            onClick={() => setOpen(true)}
            className="border border-sidebar-border bg-background text-muted-foreground shadow-xs hover:text-sidebar-accent-foreground group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:shadow-none"
          >
            <SearchIcon />
            <span className="flex-1">Search or jump to…</span>
            <kbd className="pointer-events-none ml-auto rounded border bg-muted px-1.5 font-mono text-[10px] leading-5 text-muted-foreground group-data-[collapsible=icon]:hidden">
              {mac ? "⌘K" : "Ctrl K"}
            </kbd>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>

      <CommandDialog open={open} onOpenChange={setOpen} title="Search the dashboard" description="Jump to any page by its name.">
        <CommandInput placeholder="Search pages, records and settings…" />
        <CommandList>
          <CommandEmpty>Nothing by that name.</CommandEmpty>
          {groups
            .filter((group) => group.targets.length > 0)
            .map((group) => (
              <CommandGroup key={group.heading} heading={group.heading}>
                {group.targets.map((target) => (
                  <CommandItem key={`${group.heading}:${target.href}:${target.label}`} value={`${target.label} ${target.section ?? ""} ${target.href}`} onSelect={() => go(target)}>
                    <target.icon />
                    <span>{target.label}</span>
                    {target.section ? <CommandShortcut className="tracking-normal">{target.section}</CommandShortcut> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}

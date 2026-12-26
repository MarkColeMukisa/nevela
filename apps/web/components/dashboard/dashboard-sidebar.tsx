"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Collapsible } from "radix-ui";
import {
  ActivityIcon,
  BookmarkIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  CodeIcon,
  DatabaseBackupIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  MonitorSmartphoneIcon,
  PlugIcon,
  BookOpenIcon,
  ReceiptIcon,
  ScrollTextIcon,
  ShieldBanIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SendIcon,
  SparklesIcon,
  TagsIcon,
  Trash2Icon,
  UserCircleIcon,
  UserXIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import type { DashboardLink } from "@/lib/dashboard-nav";
import { resourceIcon } from "./resource-icon";
import { SidebarSearch, type SearchTarget } from "./sidebar-search";
import { UserAvatar, UserMenuItems, type DashboardUser } from "./user-menu";

export interface NavResource {
  name: string;
  pluralLabel: string;
  slug: string;
  icon?: string;
  /** Heading it sits under, from the descriptor's `group`. */
  group?: string;
  /** Optional count badge (off by default). */
  badge?: number;
  /** This person's saved views of the resource, as "?q=…&filter[…]=…". */
  views?: { id: string; name: string; query: string }[];
}

/** A page in the sidebar. */
interface NavLink {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Saved views, shown under it when it stands on its own. */
  views?: { id: string; name: string; query: string }[];
  /** Route handlers (/api/...) and other sites are whole pages: they open in a new tab. */
  external?: boolean;
}

/** Related pages folded under one entry, which opens to show them. */
interface NavFolder {
  label: string;
  icon: LucideIcon;
  children: NavLink[];
}

type NavEntry = NavLink | NavFolder;

const isFolder = (entry: NavEntry): entry is NavFolder => "children" in entry;

/** A folder of one is just that page; an empty one is nothing. */
function folder(label: string, icon: LucideIcon, children: NavLink[]): NavEntry[] {
  if (children.length === 0) return [];
  if (children.length === 1) return children;
  return [{ label, icon, children }];
}

const isOn = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

const resourceLink = (resource: NavResource, label = resource.pluralLabel, icon: LucideIcon = resourceIcon(resource.icon)): NavLink => ({
  href: `/dashboard/${resource.slug}`,
  label,
  icon,
  views: resource.views,
});

/**
 * The app's resources, as the sidebar shows them: those without a `group` one by one, then
 * each group folded under its name (a group of one stays a single page), so a growing app
 * adds a line per group rather than a line per resource.
 */
function contentEntries(resources: NavResource[]): NavEntry[] {
  const loose: NavEntry[] = [];
  const groups = new Map<string, NavResource[]>();
  for (const resource of resources) {
    const heading = resource.group?.trim();
    if (!heading) loose.push(resourceLink(resource));
    else groups.set(heading, [...(groups.get(heading) ?? []), resource]);
  }
  const grouped = [...groups].flatMap(([heading, group]) => folder(heading, resourceIcon(group[0].icon), group.map((resource) => resourceLink(resource))));
  return [...loose, ...grouped];
}

/**
 * Sidebar navigation: a search for every page, Home and the app's chosen tabs, the app's
 * resources with related ones folded together, then the screens for running the app, folded
 * the same way (people, security), so the sidebar fits without scrolling as the app grows.
 */
export function DashboardSidebar({
  appName,
  resources,
  tabs = [],
  links = [],
  isAdmin = false,
  access = { users: false, roles: false, deleted: false },
  trash = false,
  ai = {},
  user,
}: {
  appName: string;
  resources: NavResource[];
  /** The resources put first, under Home, as the phone app's tabs are (lib/layout.ts): a shop's orders and what it sells. */
  tabs?: { name: string; title: string; role: "orders" | "catalogue" | "chosen" }[];
  /** Extra pages (see lib/dashboard-nav.ts), shown under "Platform". One with children is a folder of them. */
  links?: DashboardLink[];
  /** Whether to show the sections that manage the app itself. */
  isAdmin?: boolean;
  /** Which of the screens for managing people this person may open. */
  access?: { users: boolean; roles: boolean; deleted?: boolean; activity?: boolean; blocked?: boolean };
  /** Whether this person may delete anything, and so has a trash to look in. */
  trash?: boolean;
  /** The AI pages this person has: the assistant (and its knowledge base), and MCP for AI apps. Staff, where each is on. */
  ai?: { assistant?: boolean; mcp?: boolean; chat?: boolean };
  user: DashboardUser;
}) {
  const pathname = usePathname();
  // A saved view is the query it was saved with, so the one you're on is the one that matches.
  const search = useSearchParams().toString();

  const first = tabs.map((tab) => ({ tab, resource: resources.find((resource) => resource.name === tab.name) })).filter((entry): entry is { tab: (typeof tabs)[number]; resource: NavResource } => entry.resource !== undefined);
  const rest = resources.filter((resource) => !first.some((entry) => entry.resource.name === resource.name));

  const home: NavLink[] = [
    { href: "/dashboard", label: "Home", icon: LayoutDashboardIcon },
    ...first.map(({ tab, resource }) => resourceLink(resource, tab.title, tab.role === "orders" ? ReceiptIcon : tab.role === "catalogue" ? TagsIcon : resourceIcon(resource.icon))),
  ];
  const content = contentEntries(rest);
  // One entry under Manage opens the AI hub; its pages are each only where their feature is on.
  const hasAi = ai.assistant === true || ai.mcp === true;
  const aiPages: SearchTarget[] = [
    ...(ai.assistant ? [{ href: "/dashboard/ai/assistant", label: "Assistant", icon: SparklesIcon, section: "AI" }] : []),
    ...(ai.mcp ? [{ href: "/dashboard/ai/mcp", label: "MCP", icon: PlugIcon, section: "AI" }] : []),
    ...(ai.assistant ? [{ href: "/dashboard/ai/knowledge", label: "Knowledge", icon: BookOpenIcon, section: "AI" }] : []),
    ...(hasAi ? [{ href: "/dashboard/ai/instructions", label: "Instructions", icon: ScrollTextIcon, section: "AI" }] : []),
    ...(ai.chat ? [{ href: "/dashboard/account/chat", label: "Chat apps (Slack, Telegram)", icon: SendIcon, section: "Account" }] : []),
  ];
  const manage: NavEntry[] = [
    { href: "/dashboard/account", label: "Account", icon: UserCircleIcon },
    ...(hasAi ? [{ href: "/dashboard/ai", label: "AI", icon: SparklesIcon }] : []),
    ...folder("People", UsersIcon, [
      ...(access.users ? [{ href: "/dashboard/access/users", label: "Users", icon: UsersIcon }] : []),
      ...(access.roles ? [{ href: "/dashboard/access/roles", label: "Roles", icon: ShieldCheckIcon }] : []),
      ...(access.deleted ? [{ href: "/dashboard/access/deleted", label: "Deleted accounts", icon: UserXIcon }] : []),
    ]),
    ...folder("Security", ShieldIcon, [
      ...(access.activity ? [{ href: "/dashboard/activity", label: "Activity", icon: ActivityIcon }] : []),
      ...(access.blocked ? [{ href: "/dashboard/access/blocked", label: "Blocked addresses", icon: ShieldBanIcon }] : []),
    ]),
    ...(trash ? [{ href: "/dashboard/trash", label: "Trash", icon: Trash2Icon }] : []),
    // Copies of the whole database: administrators only.
    ...(isAdmin ? [{ href: "/dashboard/backups", label: "Backups", icon: DatabaseBackupIcon }] : []),
    // For whoever runs the app: the API its resources make, to build on.
    ...(isAdmin ? [{ href: "/dashboard/api", label: "API", icon: CodeIcon }] : []),
  ];
  const toLink = (link: DashboardLink & { href: string }): NavLink => ({
    href: link.href,
    label: link.label,
    icon: resourceIcon(link.icon),
    external: link.href.startsWith("/api/") || /^https?:\/\//.test(link.href),
  });
  const hasHref = (link: DashboardLink): link is DashboardLink & { href: string } => typeof link.href === "string";
  const platformLinks: NavEntry[] = links.flatMap((link) =>
    link.children ? folder(link.label, resourceIcon(link.icon), link.children.filter(hasHref).map(toLink)) : hasHref(link) ? [toLink(link)] : [],
  );
  // Many loose links fold into one entry; an app's own folders keep theirs.
  const platform = platformLinks.length > 3 && !platformLinks.some(isFolder) ? folder("Platform", CodeIcon, platformLinks as NavLink[]) : platformLinks;

  // The search finds everything, folded or not, and the account's own pages and saved views too.
  const flat = (entries: NavEntry[], section?: string): SearchTarget[] =>
    entries.flatMap((entry) => (isFolder(entry) ? flat(entry.children, entry.label) : [{ href: entry.href, label: entry.label, icon: entry.icon, section, external: entry.external }]));
  const views = resources.flatMap((resource) => (resource.views ?? []).map((view) => ({ href: `/dashboard/${resource.slug}?${view.query}`, label: view.name, icon: BookmarkIcon, section: resource.pluralLabel })));
  const searchGroups = [
    { heading: "Go to", targets: [...flat(home), ...flat(content), ...aiPages] },
    { heading: "Saved views", targets: views },
    {
      heading: "Manage",
      targets: [
        ...flat(manage),
        { href: "/dashboard/account/password", label: "Change password", icon: KeyRoundIcon, section: "Account" },
        { href: "/dashboard/account/sessions", label: "Devices signed in", icon: MonitorSmartphoneIcon, section: "Account" },
        ...flat(platform),
      ],
    },
  ];

  const menu = (entries: NavEntry[]) => entries.map((entry) => (isFolder(entry) ? <FolderItem key={entry.label} entry={entry} pathname={pathname} /> : <LinkItem key={entry.href} link={entry} pathname={pathname} search={search} />));

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip={appName}>
              <Link href="/dashboard">
                <div className="flex aspect-square size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <LayoutDashboardIcon className="size-4" />
                </div>
                <span className="truncate font-semibold">{appName}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarSearch groups={searchGroups} />
      </SidebarHeader>

      {/* Thin, quiet scrollbar for the rare sidebar that still needs one. */}
      <SidebarContent className="[scrollbar-width:thin] [scrollbar-color:var(--sidebar-border)_transparent]">
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>{menu(home)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {content.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Content</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{menu(content)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        <SidebarGroup>
          <SidebarGroupLabel>Manage</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>{menu(manage)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {platform.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>{menu(platform)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" tooltip={user.email}>
                  <UserAvatar user={user} className="size-8 rounded-md" />
                  <span className="grid min-w-0 flex-1 text-left leading-tight">
                    <span className="truncate text-sm font-medium">{user.name || "Signed in"}</span>
                    <span className="truncate text-xs text-muted-foreground">{user.email}</span>
                  </span>
                  <ChevronsUpDownIcon className="ml-auto" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-60">
                <UserMenuItems user={user} />
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

function LinkBody({ link }: { link: NavLink }) {
  return (
    <>
      <link.icon />
      <span>{link.label}</span>
    </>
  );
}

/** The link itself. It passes on what the button it sits in gives it (its classes, its active state). */
function LinkAnchor({ link, children, ...props }: { link: NavLink; children: React.ReactNode } & Omit<React.ComponentProps<"a">, "href">) {
  return link.external ? (
    <a {...props} href={link.href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <Link {...props} href={link.href}>
      {children}
    </Link>
  );
}

/** A page on its own line, with its saved views under it. */
function LinkItem({ link, pathname, search }: { link: NavLink; pathname: string; search: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={link.href === "/dashboard" ? pathname === link.href : isOn(pathname, link.href)} tooltip={link.label}>
        <LinkAnchor link={link}>
          <LinkBody link={link} />
        </LinkAnchor>
      </SidebarMenuButton>
      {link.views && link.views.length > 0 && (
        <SidebarMenuSub>
          {link.views.map((view) => (
            <SidebarMenuSubItem key={view.id}>
              <SidebarMenuSubButton asChild isActive={pathname === link.href && search === view.query}>
                <Link href={`${link.href}?${view.query}`}>
                  <span>{view.name}</span>
                </Link>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </SidebarMenuSub>
      )}
    </SidebarMenuItem>
  );
}

/**
 * Related pages under one entry. It opens by itself when you're on one of its pages, and
 * otherwise stays as you left it. With the sidebar folded to icons, it opens a menu beside it.
 */
function FolderItem({ entry, pathname }: { entry: NavFolder; pathname: string }) {
  const { state, isMobile } = useSidebar();
  const active = entry.children.some((child) => isOn(pathname, child.href));
  const [open, setOpen] = useState(active);
  // Arriving on one of its pages opens it; leaving doesn't close it.
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) setOpen(true);
  }

  if (state === "collapsed" && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton isActive={active} tooltip={entry.label}>
              <entry.icon />
              <span>{entry.label}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-48">
            <DropdownMenuLabel>{entry.label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {entry.children.map((child) => (
              <DropdownMenuItem key={child.href} asChild>
                <LinkAnchor link={child}>
                  <LinkBody link={child} />
                </LinkAnchor>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen} className="group/folder">
      <SidebarMenuItem>
        <Collapsible.Trigger asChild>
          <SidebarMenuButton tooltip={entry.label} isActive={active && !open}>
            <entry.icon />
            <span>{entry.label}</span>
            <ChevronRightIcon className="ml-auto transition-transform duration-200 group-data-[state=open]/folder:rotate-90" />
          </SidebarMenuButton>
        </Collapsible.Trigger>
        <Collapsible.Content>
          <SidebarMenuSub>
            {entry.children.map((child) => (
              <SidebarMenuSubItem key={child.href}>
                <SidebarMenuSubButton asChild isActive={isOn(pathname, child.href)}>
                  <LinkAnchor link={child}>
                    <span>{child.label}</span>
                  </LinkAnchor>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </Collapsible.Content>
      </SidebarMenuItem>
    </Collapsible.Root>
  );
}

// Extra dashboard sidebar links (kept in Flare's shape).
// Add your own links outside the generated block.
// generated:start
export interface DashboardLink {
  label: string;
  /** Where it goes. A folder (one with children) has none of its own. */
  href?: string;
  /** A resource icon name, e.g. "shield" (see components/dashboard/resource-icon.tsx). */
  icon: string;
  /** Links folded under this one, which opens to show them: { label: "Reports", icon: "chart", children: [...] }. */
  children?: DashboardLink[];
}

export const generatedDashboardLinks: DashboardLink[] = [];
// generated:end

/** Links shown under "Platform" in the dashboard sidebar. */
export const dashboardLinks: DashboardLink[] = [
  ...generatedDashboardLinks,
];

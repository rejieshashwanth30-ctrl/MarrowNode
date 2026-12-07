export type GraphPartCategory =
  | 'root'
  | 'entry'
  | 'area'
  | 'logic'
  | 'utilities'
  | 'database'
  | 'external'
  | 'assets'
  | 'tests'
  | 'file';

export interface GraphCategoryStyle {
  category: GraphPartCategory;
  shortLabel: string;
  badgeLabel: string;
  meaning: string;
  dotClass: string;
  cardTintClass: string;
  headerTintClass: string;
  leftAccentClass: string;
  iconBgClass: string;
  iconTextClass: string;
  labelTextClass: string;
}

const CATEGORY_STYLES: Record<GraphPartCategory, GraphCategoryStyle> = {
  root: {
    category: 'root',
    shortLabel: 'Project Root',
    badgeLabel: 'PROJECT ROOT',
    meaning: 'Root workspace overview',
    dotClass: 'bg-[#2C5540] dark:bg-[#78A98B]',
    cardTintClass: 'bg-gradient-to-b from-surface to-[#F4F7F5] dark:from-[#1B2820] dark:to-[#131C16]',
    headerTintClass: 'bg-[#EEF4F0] dark:bg-[#203026]',
    leftAccentClass: 'border-l-[3px] border-l-[#2C5540] dark:border-l-[#78A98B]',
    iconBgClass: 'bg-forest/15 dark:bg-[#243B2C]',
    iconTextClass: 'text-forest dark:text-[#9AC6A7]',
    labelTextClass: 'text-forest dark:text-[#9AC6A7]',
  },
  entry: {
    category: 'entry',
    shortLabel: 'Starting Point',
    badgeLabel: 'STARTING POINT',
    meaning: 'Where the application starts',
    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    cardTintClass: 'bg-[#F6FBF8] dark:bg-[#132019]',
    headerTintClass: 'bg-emerald-50/75 dark:bg-emerald-950/35',
    leftAccentClass: 'border-l-[3px] border-l-emerald-600 dark:border-l-emerald-400',
    iconBgClass: 'bg-emerald-100/80 dark:bg-emerald-900/45',
    iconTextClass: 'text-emerald-700 dark:text-emerald-300',
    labelTextClass: 'text-emerald-800 dark:text-emerald-300',
  },
  area: {
    category: 'area',
    shortLabel: 'Project Area',
    badgeLabel: 'PROJECT AREA',
    meaning: 'A main functional area of the project',
    dotClass: 'bg-sky-600 dark:bg-sky-400',
    cardTintClass: 'bg-[#F5F9FD] dark:bg-[#131B24]',
    headerTintClass: 'bg-sky-50/80 dark:bg-sky-950/35',
    leftAccentClass: 'border-l-[3px] border-l-sky-600 dark:border-l-sky-400',
    iconBgClass: 'bg-sky-100/80 dark:bg-sky-900/45',
    iconTextClass: 'text-sky-700 dark:text-sky-300',
    labelTextClass: 'text-sky-800 dark:text-sky-300',
  },
  logic: {
    category: 'logic',
    shortLabel: 'Core Logic',
    badgeLabel: 'CORE LOGIC',
    meaning: 'Important application logic and services',
    dotClass: 'bg-violet-600 dark:bg-violet-400',
    cardTintClass: 'bg-[#F8F6FC] dark:bg-[#181623]',
    headerTintClass: 'bg-violet-50/75 dark:bg-violet-950/35',
    leftAccentClass: 'border-l-[3px] border-l-violet-600 dark:border-l-violet-400',
    iconBgClass: 'bg-violet-100/80 dark:bg-violet-900/45',
    iconTextClass: 'text-violet-700 dark:text-violet-300',
    labelTextClass: 'text-violet-800 dark:text-violet-300',
  },
  utilities: {
    category: 'utilities',
    shortLabel: 'Shared Utilities',
    badgeLabel: 'SHARED UTILITIES',
    meaning: 'Reusable helper code and shared types',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    cardTintClass: 'bg-[#FCF9F2] dark:bg-[#1F1A12]',
    headerTintClass: 'bg-amber-50/75 dark:bg-amber-950/35',
    leftAccentClass: 'border-l-[3px] border-l-amber-600 dark:border-l-amber-400',
    iconBgClass: 'bg-amber-100/80 dark:bg-amber-900/45',
    iconTextClass: 'text-amber-700 dark:text-amber-300',
    labelTextClass: 'text-amber-800 dark:text-amber-300',
  },
  database: {
    category: 'database',
    shortLabel: 'Database Area',
    badgeLabel: 'DATABASE LAYER',
    meaning: 'Database models, schema, or data access',
    dotClass: 'bg-teal-600 dark:bg-teal-400',
    cardTintClass: 'bg-[#F4FAFA] dark:bg-[#121F20]',
    headerTintClass: 'bg-teal-50/75 dark:bg-teal-950/35',
    leftAccentClass: 'border-l-[3px] border-l-teal-600 dark:border-l-teal-400',
    iconBgClass: 'bg-teal-100/80 dark:bg-teal-900/45',
    iconTextClass: 'text-teal-700 dark:text-teal-300',
    labelTextClass: 'text-teal-800 dark:text-teal-300',
  },
  external: {
    category: 'external',
    shortLabel: 'External Package',
    badgeLabel: 'EXTERNAL PACKAGE',
    meaning: 'Installed package from outside the project',
    dotClass: 'bg-slate-500 dark:bg-slate-400',
    cardTintClass: 'bg-[#F7F8FA] dark:bg-[#16191D]',
    headerTintClass: 'bg-slate-100/75 dark:bg-slate-800/40',
    leftAccentClass: '',
    iconBgClass: 'bg-slate-200/75 dark:bg-slate-800',
    iconTextClass: 'text-slate-600 dark:text-slate-300',
    labelTextClass: 'text-slate-600 dark:text-slate-300',
  },
  assets: {
    category: 'assets',
    shortLabel: 'Assets',
    badgeLabel: 'ASSETS & PUBLIC',
    meaning: 'Static files and public assets',
    dotClass: 'bg-stone-500 dark:bg-stone-400',
    cardTintClass: 'bg-[#F9F9F7] dark:bg-[#181A18]',
    headerTintClass: 'bg-stone-100/75 dark:bg-stone-800/35',
    leftAccentClass: 'border-l-[3px] border-l-stone-400 dark:border-l-stone-500',
    iconBgClass: 'bg-stone-200/70 dark:bg-stone-800/60',
    iconTextClass: 'text-stone-600 dark:text-stone-300',
    labelTextClass: 'text-stone-700 dark:text-stone-300',
  },
  tests: {
    category: 'tests',
    shortLabel: 'Tests',
    badgeLabel: 'TESTS',
    meaning: 'Automated verification and test suites',
    dotClass: 'bg-cyan-600 dark:bg-cyan-400',
    cardTintClass: 'bg-[#F4F9FB] dark:bg-[#121D21]',
    headerTintClass: 'bg-cyan-50/75 dark:bg-cyan-950/35',
    leftAccentClass: 'border-l-[3px] border-l-cyan-600 dark:border-l-cyan-400',
    iconBgClass: 'bg-cyan-100/75 dark:bg-cyan-900/45',
    iconTextClass: 'text-cyan-700 dark:text-cyan-300',
    labelTextClass: 'text-cyan-800 dark:text-cyan-300',
  },
  file: {
    category: 'file',
    shortLabel: 'Source File',
    badgeLabel: 'SOURCE FILE',
    meaning: 'Individual code file',
    dotClass: 'bg-sky-600 dark:bg-sky-400',
    cardTintClass: 'bg-[#F8FAFC] dark:bg-[#151D22]',
    headerTintClass: 'bg-slate-100/70 dark:bg-slate-800/35',
    leftAccentClass: 'border-l-[3px] border-l-sky-600 dark:border-l-sky-400',
    iconBgClass: 'bg-sky-100/75 dark:bg-sky-900/45',
    iconTextClass: 'text-sky-700 dark:text-sky-300',
    labelTextClass: 'text-sky-800 dark:text-sky-300',
  },
};

export function resolveGraphCategory(
  type: string,
  isEntryPoint?: boolean,
  isExternal?: boolean
): GraphPartCategory {
  if (isExternal) return 'external';
  if (type === 'Root') return 'root';
  if (isEntryPoint) return 'entry';

  const lower = (type || '').toLowerCase();
  if (lower.includes('db') || lower.includes('database') || lower.includes('prisma') || lower.includes('model')) {
    return 'database';
  }
  if (lower.includes('service') || lower.includes('auth') || lower.includes('core') || lower.includes('domain')) {
    return 'logic';
  }
  if (lower.includes('util') || lower.includes('helper') || lower.includes('common') || lower.includes('type')) {
    return 'utilities';
  }
  if (lower.includes('test')) {
    return 'tests';
  }
  if (lower.includes('asset') || lower.includes('public') || lower.includes('static')) {
    return 'assets';
  }
  if (lower === 'file') {
    return 'file';
  }
  return 'area';
}

export function getGraphCategoryStyle(
  type: string,
  isEntryPoint?: boolean,
  isExternal?: boolean
): GraphCategoryStyle {
  return CATEGORY_STYLES[resolveGraphCategory(type, isEntryPoint, isExternal)];
}

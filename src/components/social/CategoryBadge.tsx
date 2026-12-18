import { categoryLabel } from "@/lib/social-categories";

export function CategoryBadge({ category, className = "" }: { category: string | null; className?: string }) {
  return (
    <span
      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand/10 text-brand whitespace-nowrap ${className}`}
    >
      {categoryLabel(category)}
    </span>
  );
}

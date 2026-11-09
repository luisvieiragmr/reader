import Link from "next/link";
import type { Id } from "../../convex/_generated/dataModel";

export function SavedArticleRow({
  article,
  pending = false,
}: {
  article: {
    _id: Id<"articles"> | string;
    title: string;
    imageUrl?: string;
  };
  pending?: boolean;
}) {
  const className = "flex items-center gap-3 py-3.5 md:gap-5 md:py-6 xl:py-7";
  const body = (
    <>
      {article.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={article.imageUrl}
          alt=""
          className="size-8 shrink-0 rounded-md object-cover md:size-14 xl:size-16"
        />
      ) : (
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white/10 text-xs font-semibold text-white/80 md:size-14 md:text-base xl:size-16"
        >
          {article.title.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="queue-item-title min-w-0 flex-1 text-[1.02rem] font-medium tracking-tight text-[#f3f3f3] md:text-[1.55rem] md:leading-snug xl:text-[1.75rem]">
        {article.title}
      </span>
    </>
  );
  return (
    <li>
      {pending ? (
        <div className={className} aria-busy="true">
          {body}
        </div>
      ) : (
        <Link href={`/read/${article._id}`} className={className}>
          {body}
        </Link>
      )}
    </li>
  );
}

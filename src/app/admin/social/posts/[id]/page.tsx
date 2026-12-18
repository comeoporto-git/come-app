import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import Image from "next/image";
import { supabase } from "@/lib/notion";
import { SocialBreadcrumb } from "@/components/social/SocialBreadcrumb";
import { PostReviewPanel, type PostComment } from "@/components/social/PostReviewPanel";
import { PostPublishPanel } from "@/components/social/PostPublishPanel";
import { PostCaptionEditor } from "@/components/social/PostCaptionEditor";
import { PostCategoryPicker } from "@/components/social/PostCategoryPicker";
import { PostCarouselEditor, type CarouselPhoto } from "@/components/social/PostCarouselEditor";

type PostRow = {
  id: string;
  caption: string | null;
  status: string;
  category: string | null;
  scheduled_for: string | null;
  published_at: string | null;
  ig_permalink: string | null;
  photo: { id: string; blob_url: string; filename: string | null; parent_folder_name: string | null } | null;
};

const CANDIDATE_PHOTO_LIMIT = 60;

const STATUS_LABEL: Record<string, string> = {
  draft: "Rascunho",
  in_review: "Por rever",
  approved: "Copy aprovada",
  scheduled: "Agendada",
  published: "Publicada",
  archived: "Arquivada",
};

export default async function SocialPostDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || session.user.role !== "Admin") redirect("/");

  const { id } = await params;

  const [{ data: post }, { data: comments }, { data: extraRows }] = await Promise.all([
    supabase
      .from("social_posts")
      .select(
        "id, caption, status, category, scheduled_for, published_at, ig_permalink, photo:social_photos(id, blob_url, filename, parent_folder_name)"
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("social_post_comments")
      .select("id, author_type, body, created_at")
      .eq("post_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("social_post_extra_photos")
      .select("position, photo:social_photos(id, blob_url, filename)")
      .eq("post_id", id)
      .order("position", { ascending: true }),
  ]);

  if (!post) notFound();
  const typedPost = post as unknown as PostRow;

  const extraPhotos = ((extraRows ?? []) as unknown as { photo: CarouselPhoto | null }[])
    .map((r) => r.photo)
    .filter((p): p is CarouselPhoto => p !== null);

  const usedIds = new Set(
    [typedPost.photo?.id, ...extraPhotos.map((p) => p.id)].filter((id): id is string => Boolean(id))
  );
  const { data: candidateRows } = await supabase
    .from("social_photos")
    .select("id, blob_url, filename")
    .eq("review_status", "approved")
    .order("ai_score", { ascending: false, nullsFirst: false })
    .limit(CANDIDATE_PHOTO_LIMIT);
  const candidatePhotos = ((candidateRows ?? []) as CarouselPhoto[]).filter((p) => !usedIds.has(p.id));

  return (
    <div className="min-h-screen text-ink">
      <SocialBreadcrumb crumbs={[{ label: "Textos", href: "/admin/social/posts" }, { label: typedPost.photo?.filename ?? "Publicação" }]} />
      <main className="max-w-5xl px-4 md:px-8 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-3">
            <div className="relative aspect-square bg-black/20 rounded-2xl overflow-hidden">
              {typedPost.photo?.blob_url && (
                <Image
                  src={typedPost.photo.blob_url}
                  alt={typedPost.photo.filename ?? ""}
                  fill
                  sizes="(max-width: 1024px) 100vw, 50vw"
                  className="object-cover"
                />
              )}
            </div>
            <div className="flex items-center justify-between">
              <p className="text-xs text-ink-muted">
                {typedPost.photo?.filename}
                {typedPost.photo?.parent_folder_name && ` · ${typedPost.photo.parent_folder_name}`}
              </p>
              <div className="flex items-center gap-2">
                <PostCategoryPicker postId={typedPost.id} category={typedPost.category} />
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white border border-line-soft text-ink-muted">
                  {STATUS_LABEL[typedPost.status] ?? typedPost.status}
                </span>
              </div>
            </div>

            <PostCarouselEditor
              key={[typedPost.photo?.id, ...extraPhotos.map((p) => p.id)].join(",")}
              postId={typedPost.id}
              extraPhotos={extraPhotos}
              candidatePhotos={candidatePhotos}
            />

            {typedPost.photo?.id && (
              <div className={extraPhotos.length > 0 ? "grid grid-cols-2 gap-2" : ""}>
                <a
                  href={`/api/social/photo/${typedPost.photo.id}`}
                  download
                  className="block text-center text-sm font-semibold bg-white border border-line-soft hover:bg-gray-50 text-ink py-2.5 rounded-xl transition-colors"
                >
                  ⬇ Descarregar {extraPhotos.length > 0 ? "capa" : "foto"}
                </a>
                {extraPhotos.map((photo, i) => (
                  <a
                    key={photo.id}
                    href={`/api/social/photo/${photo.id}`}
                    download
                    className="block text-center text-sm font-semibold bg-white border border-line-soft hover:bg-gray-50 text-ink py-2.5 rounded-xl transition-colors"
                  >
                    ⬇ Foto {i + 2}
                  </a>
                ))}
              </div>
            )}

            <PostCaptionEditor key={typedPost.caption ?? ""} postId={typedPost.id} initialCaption={typedPost.caption} />
          </div>

          <div className="space-y-4">
            <PostPublishPanel
              postId={typedPost.id}
              status={typedPost.status}
              scheduledFor={typedPost.scheduled_for}
              publishedAt={typedPost.published_at}
              igPermalink={typedPost.ig_permalink}
            />
            <PostReviewPanel
              postId={typedPost.id}
              status={typedPost.status}
              comments={(comments ?? []) as PostComment[]}
            />
          </div>
        </div>
      </main>
    </div>
  );
}

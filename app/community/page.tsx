import type { Metadata } from "next";
import { CommunityScreen } from "@/components/community/community-screen";
import { CommunityV2Screen } from "@/components/community/community-v2-screen";
export const metadata: Metadata = { title: "社区" };
export default async function CommunityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  if (query.module === "growth") {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === "string") search.set(key, value);
    }
    const postId = typeof query.post === "string" && /^[0-9a-f-]{36}$/i.test(query.post) ? query.post : undefined;
    if (!search.has("view")) search.set("view", "mine");
    if (!search.has("kind")) search.set("kind", "artwork");
    return <main className="community-page"><div className="community-growth-entry-heading"><a href="/community">← 返回社区</a><h1>个人作品成长档案</h1></div><CommunityScreen key={postId || "growth-feed"} postId={postId} initialSearch={search.toString()} /></main>;
  }
  return <main className="community-v2-page"><CommunityV2Screen /></main>;
}

import Explorer from "../../explorer";
export default async function Page({
  params,
}: {
  params: Promise<{ section: string; id?: string[] }>;
}) {
  const { section, id } = await params;
  return <Explorer section={section} initial={id?.[0]} />;
}

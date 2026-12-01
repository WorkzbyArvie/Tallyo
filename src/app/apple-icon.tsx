import { ImageResponse } from "next/og";

/** 180×180 PNG for iOS home screen / bookmarks (same tally mark as icon.svg). */
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  const bar = (left: number) => <div style={{ position: "absolute", left, top: 45, width: 14, height: 90, borderRadius: 7, background: "#a3e635" }} />;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: "#050605" }}>
        {bar(41)}
        {bar(69)}
        {bar(97)}
        {bar(125)}
        <div style={{ position: "absolute", left: 22, top: 83, width: 136, height: 14, borderRadius: 7, background: "#d9f99d", transform: "rotate(-25deg)" }} />
      </div>
    ),
    size,
  );
}

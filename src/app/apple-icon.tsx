import { ImageResponse } from "next/og";

/** 180×180 PNG for iOS home screen / bookmarks (same mark as icon.svg). */
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: "#a3e635" }}>
        <div style={{ position: "absolute", left: 37, top: 37, width: 106, height: 31, borderRadius: 8, background: "#050605" }} />
        <div style={{ position: "absolute", left: 75, top: 37, width: 30, height: 106, borderRadius: 8, background: "#050605" }} />
      </div>
    ),
    size,
  );
}

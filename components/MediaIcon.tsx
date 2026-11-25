import { VideoCameraOutlined } from "@ant-design/icons";
import type { MediaType } from "@prisma/client";
import { mediaTypeDef } from "@/lib/media/types";

const ICONS = { movie: VideoCameraOutlined };

/** A media category's icon (from the registry), labelled with the category. */
export default function MediaIcon({ type, style }: { type: MediaType; style?: React.CSSProperties }) {
  const def = mediaTypeDef(type);
  const Icon = ICONS[def.icon];
  return <Icon aria-label={`${def.label} list`} style={style} />;
}

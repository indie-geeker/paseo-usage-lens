import { Platform } from "react-native";

export function setHoverTitle(target: unknown, title: string) {
  if (Platform.OS !== "web") return;
  if (
    target &&
    typeof target === "object" &&
    "setAttribute" in target &&
    typeof target.setAttribute === "function"
  ) {
    target.setAttribute("title", title);
  }
}

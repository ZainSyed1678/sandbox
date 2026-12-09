import type { Metadata } from "next";
import { Learn } from "../../components/Learn";

export const metadata: Metadata = { title: "Learn classic architectures · System Design Sandbox" };

export default function LearnRoute() {
  return <Learn />;
}

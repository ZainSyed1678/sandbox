import type { Metadata } from "next";
import { Tour } from "../../components/Tour";

export const metadata: Metadata = { title: "How it works · System Design Sandbox" };

export default function TourRoute() {
  return <Tour />;
}

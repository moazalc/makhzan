import { redirect } from "next/navigation";
import { guardPage } from "@/lib/rbac/guard";

export default async function BooksPage() {
  await guardPage("books:read");
  redirect("/books/journal");
}

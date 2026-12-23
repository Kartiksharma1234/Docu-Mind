import { Link } from "react-router-dom";
import { CatalogueLabel } from "@/components/ui/Catalogue";

export function NotFoundPage() {
  return (
    <div className="relative z-10 flex min-h-screen items-center px-6 sm:px-16">
      <div className="max-w-xl">
        <CatalogueLabel fig={404}>Misfiled</CatalogueLabel>
        <h1 className="mt-4 text-4xl text-paper-100 sm:text-5xl">No drawer by that name.</h1>
        <p className="mt-4 text-paper-300">Whatever was meant to be here has been shelved somewhere else, or never was.</p>
        <Link
          to="/library"
          className="mt-8 inline-block text-paper-100 underline decoration-lamp-400/60 underline-offset-4 hover:decoration-lamp-400"
        >
          Back to the archive
        </Link>
      </div>
    </div>
  );
}

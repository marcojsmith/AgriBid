import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Tractor } from "lucide-react";

import { DepositLines } from "@/components/ds/DepositLines";
import type { DepositSettings } from "@/components/ds/FeesRulesSheet";
import { Button } from "@/components/ui/button";
import { heroSrcSet, type CardPhoto } from "@/lib/cardPhoto";

/** The lot whose photo tops the page. */
export interface HeroPhoto {
  href: string;
  /** "2016 John Deere 8370RT". */
  title: string;
  /** "Current bid R 230 000". */
  price: string;
  imageUrl: string;
  /** Smaller copies of `imageUrl`, when it has them. */
  card?: CardPhoto;
}

interface HomeHeroProps {
  /** `loading` holds the photo's place; `null` leaves a plain green band. */
  photo: HeroPhoto | "loading" | null;
  /** Called when the photo cannot be shown. */
  onPhotoError: (imageUrl: string) => void;
  /** The line under the heading; empty while loading. */
  line: ReactNode;
  /** Undefined while a likely sign-in is still loading. */
  signedIn: boolean | undefined;
  /** Undefined until the settings arrive. */
  deposit: DepositSettings | undefined;
  onHowItWorks: () => void;
}

const STEPS = ["Register", "Bid", "Pay, collect"];

const MAIN_ACTION =
  "w-full bg-hero-foreground text-base text-hero hover:bg-hero-foreground/90";

/** The default ring colour is all but invisible on the green band. */
const FOCUS = "focus-visible:outline-hero-foreground";

/**
 * The photo covers its link's own outline, so the ring is drawn on top: cream
 * with green inside, to show on any picture.
 */
const PHOTO_RING =
  "after:pointer-events-none after:absolute after:inset-0 after:z-10 after:border-hero-foreground after:outline-hero focus-visible:after:border-4 focus-visible:after:outline-2 focus-visible:after:-outline-offset-[6px]";

const PHOTO_BOX =
  "h-[200px] sm:h-[300px] md:absolute md:inset-y-0 md:right-0 md:left-1/2 md:h-auto";

/** Full width on phones; half from `md`, where the box is at least 400px high. */
const PHOTO_SIZES = "(min-width: 1068px) 50vw, (min-width: 768px) 534px, 100vw";

/**
 * The top of Home, machine first: the photo of the most engaged lot (a link to
 * it, with its name and price small in the corner), what AgriBid is, how many
 * lots are open, and how to start. All text sits on solid green, never on the
 * photo, so it reads over any picture. Phones stack photo then text; from `md`
 * the photo takes the right side. Signed in, "My bids" replaces "Register to
 * bid" and the steps go. What is not yet known holds its place, hidden, so
 * nothing flashes or moves when it arrives.
 *
 * @param props - Component props
 * @param props.photo - The lot photo, `loading`, or null
 * @param props.onPhotoError - Called when the photo fails to load
 * @param props.line - The line under the heading
 * @param props.signedIn - Whether the visitor is signed in
 * @param props.deposit - The deposit setting
 * @param props.onHowItWorks - Opens the How it works sheet
 * @returns The hero
 */
export function HomeHero({
  photo,
  onPhotoError,
  line,
  signedIn,
  deposit,
  onHowItWorks,
}: HomeHeroProps) {
  // A copy that fails to load is given up first: the original may be fine.
  const [failedCopies, setFailedCopies] = useState<string | null>(null);
  const offered =
    photo === "loading" || photo === null
      ? undefined
      : heroSrcSet(photo.card, photo.imageUrl);
  const copies = offered === failedCopies ? undefined : offered;
  // The signed-out block stays hidden until it is known to be right.
  const settling =
    signedIn === undefined || (!signedIn && deposit === undefined);
  return (
    <section
      data-slot="home-hero"
      aria-labelledby="home-hero-title"
      className="relative bg-hero text-hero-foreground md:flex md:min-h-[400px] md:items-center"
    >
      {photo === "loading" || photo === null ? (
        <div
          aria-hidden="true"
          data-slot="hero-photo"
          className={`flex items-center justify-center ${PHOTO_BOX}`}
        >
          {photo === null ? (
            <Tractor className="size-16 text-hero-muted" />
          ) : null}
        </div>
      ) : (
        <Link
          to={photo.href}
          data-slot="hero-photo"
          className={`relative block overflow-hidden ${PHOTO_RING} ${PHOTO_BOX}`}
        >
          <img
            // The page's largest picture: ahead of the grid and sale photos.
            fetchPriority="high"
            sizes={copies ? PHOTO_SIZES : undefined}
            srcSet={copies}
            src={photo.imageUrl}
            alt=""
            onError={() => {
              if (copies) setFailedCopies(copies);
              else onPhotoError(photo.imageUrl);
            }}
            className="absolute inset-0 size-full object-cover"
          />
          <span
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-14 bg-linear-to-t from-hero to-transparent md:inset-y-0 md:right-auto md:h-auto md:w-1/4 md:bg-linear-to-r"
          />
          <span className="num absolute top-2 right-2 left-2 ml-auto w-fit max-w-[calc(100%-1rem)] rounded bg-hero px-2 py-1 text-right text-xs leading-snug text-hero-foreground">
            <span className="block truncate font-semibold">{photo.title}</span>
            <span className="block">{photo.price}</span>
          </span>
        </Link>
      )}

      <div className="mx-auto w-full max-w-page px-4 pt-3 pb-4 md:py-10">
        <div className="relative max-w-md md:w-[46%] md:max-w-lg">
          <h1
            id="home-hero-title"
            className="font-display text-title leading-[1.15] font-semibold text-balance md:text-4xl"
          >
            Buy farm machinery by online auction
          </h1>
          <p className="num mt-1.5 min-h-6 text-base">{line}</p>

          {signedIn === undefined ? (
            <div className="invisible">
              <Button asChild className={`mt-3 h-12 ${MAIN_ACTION}`}>
                <span>Register to bid</span>
              </Button>
            </div>
          ) : (
            <Button asChild className={`mt-3 h-12 ${MAIN_ACTION} ${FOCUS}`}>
              {signedIn ? (
                <Link to="/dashboard/bids">My bids</Link>
              ) : (
                <Link to="/sign-up">Register to bid</Link>
              )}
            </Button>
          )}

          {signedIn ? null : (
            <div className={settling ? "invisible" : undefined}>
              {deposit === undefined || deposit.enabled ? (
                <DepositLines
                  onDark
                  amount={deposit?.amount}
                  refundDays={deposit?.refundDays}
                  className="mt-2.5"
                />
              ) : null}
              <ol
                aria-label="Three steps"
                className="mt-3.5 flex flex-wrap justify-between gap-x-3 gap-y-2 text-sm font-semibold"
              >
                {STEPS.map((step, i) => (
                  <li key={step} className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="num flex size-6 items-center justify-center rounded-sm bg-hero-foreground text-xs font-bold text-hero"
                    >
                      {i + 1}
                    </span>
                    {step}
                  </li>
                ))}
              </ol>
              <div className="mt-1 min-h-11 text-center">
                {settling ? null : (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={onHowItWorks}
                    className={`min-h-11 min-w-11 rounded-sm px-2 text-base font-semibold underline underline-offset-2 ${FOCUS}`}
                  >
                    How it works
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

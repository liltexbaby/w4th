import SliderShell from "@/components/SliderShell";
import { HERO_BG } from "@/components/blizzardPalette";
import Image from "next/image";

export default function Home() {
  return (
    <main
      className="flex min-h-screen h-dvh w-screen items-center justify-center overflow-hidden relative"
      style={{ background: HERO_BG }}
    >
      {/* W4TH Logo - positioned top left, aligned with canvas */}
      {/* <div className="absolute top-8 left-1/2 -translate-x-1/2 md:left-[calc(50%-min(40vw,80vh)/2)] md:translate-x-0 w-[min(80vw,80vh)] md:w-auto">
        <Image
          src="/w4th-logo-white.svg"
          alt="W4TH Records"
          width={120}
          height={40}
          className="w-24 md:w-32"
          priority
        />
      </div> */}
      
      <SliderShell />
    </main>
  );
}

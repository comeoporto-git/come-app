import Image from "next/image";

type Props = {
  src: string;
  alt: string;
  sizes: string;
  preload?: boolean;
  position?: string;
  className?: string;
};

/** A photograph that fills its frame. The frame sets the ratio. */
export function Picture({ src, alt, sizes, preload, position, className }: Props) {
  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      quality={80}
      preload={preload}
      className={className}
      style={position ? { objectPosition: position } : undefined}
    />
  );
}

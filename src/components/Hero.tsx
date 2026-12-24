import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform } from "motion/react";
import { ArrowDown } from "lucide-react";
import { footer, hero, links } from "../lib/content";
import type { HeroLayout } from "./three/Lake";

// three.js loads after the page's own content, so the title never waits on it
const Lake = lazy(() => import("./three/Lake"));

const ease = [0.16, 1, 0.3, 1] as const;
const roleChars = [...hero.role];
const TYPE_MS = 42;         // per character of the role
// the title's words, with each word's first letter index so the letters rise in one continuous stagger
const words = hero.greeting.split(" ").map((word, w, all) => ({
    word,
    start: all.slice(0, w).reduce((n, prev) => n + prev.length, 0),
}));

// An element's layout position inside an ancestor. Layout offsets ignore transforms, so the scroll lift,
// the mouse shift and the letters' entrance never move the measurement.
function offsetIn(el: HTMLElement, root: HTMLElement) {
    let x = 0;
    let y = 0;
    for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) {
        x += n.offsetLeft;
        y += n.offsetTop;
    }
    return { x, y };
}

// The hero: a still lake at night. The name stands on the horizon and the water reflects it.
export default function Hero() {
    const ref = useRef<HTMLElement>(null);
    const reduce = useReducedMotion();

    // Where each word of the name sits (a zero-size probe on each word's baseline). The last baseline is
    // the lake's horizon, so the name stands on it on any screen and however the title wraps.
    const layout = useMotionValue<HeroLayout | null>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const measure = () => {
            const probes = [...el.querySelectorAll<HTMLElement>(".title__base")];
            if (!probes.length || !el.offsetHeight) return;
            const placed = probes.map((probe, i) => ({ text: words[i].word, ...offsetIn(probe, el) }));
            const horizon = Math.max(...placed.map((w) => w.y));
            el.style.setProperty("--horizon", `${horizon}px`);
            layout.set({
                width: el.offsetWidth,
                height: el.offsetHeight,
                horizon,
                fontSize: parseFloat(getComputedStyle(probes[0]).fontSize),
                words: placed,
            });
        };
        measure();
        document.fonts?.ready.then(measure);
        const observer = new ResizeObserver(measure);
        // watch the heading too: its size or place can change (fonts, CSS, root font size) while the hero's own box doesn't
        observer.observe(el);
        const title = el.querySelector(".title");
        if (title) observer.observe(title);
        const content = el.querySelector(".hero__content");
        if (content) observer.observe(content, { box: "border-box" });   // border-box: a padding change counts
        return () => observer.disconnect();
    }, [layout]);

    // Scroll: the title lifts away, and the lake's world lifts with it (inside the scene).
    const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
    const contentY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [0, -160]);
    const contentOpacity = useTransform(scrollYProgress, [0, 0.75], reduce ? [1, 1] : [1, 0]);

    // Entrance: the name fades and rises in, then the role types itself out and the rest rises in.
    // Reduced motion shows the finished hero at once.
    const [formed, setFormed] = useState(!!reduce);
    // the CSS sky stays dark until the lake has drawn its first frame (or, without WebGL or on a slow load,
    // a moment has passed), so the page never opens on flat bands of colour
    const [lit, setLit] = useState(!!reduce);
    useEffect(() => {
        if (lit) return;
        const timer = window.setTimeout(() => setLit(true), 1800);
        return () => window.clearTimeout(timer);
    }, [lit]);
    useEffect(() => {
        if (reduce) return;
        const timer = window.setTimeout(() => setFormed(true), 1200);
        return () => window.clearTimeout(timer);
    }, [reduce]);
    const [typed, setTyped] = useState(reduce ? roleChars.length : 0);
    const [caret, setCaret] = useState(false);
    useEffect(() => {
        if (!formed || reduce) return;
        const timers: number[] = [];
        timers.push(window.setTimeout(() => setCaret(true), 250));
        roleChars.forEach((_, i) => timers.push(window.setTimeout(() => setTyped(i + 1), 450 + i * TYPE_MS)));
        // the caret blinks a few times once the line is typed, then goes
        timers.push(window.setTimeout(() => setCaret(false), 450 + roleChars.length * TYPE_MS + 1800));
        return () => timers.forEach(window.clearTimeout);
    }, [formed, reduce]);

    // Depth: the lines sit at different distances, so the mouse shifts the nearer ones further
    const px = useMotionValue(0);
    const py = useMotionValue(0);
    const sx = useSpring(px, { stiffness: 60, damping: 18 });
    const sy = useSpring(py, { stiffness: 60, damping: 18 });
    useEffect(() => {
        if (reduce) return;
        const onMove = (e: PointerEvent) => {
            if (e.pointerType !== "mouse") return;
            px.set(e.clientX / window.innerWidth - 0.5);
            py.set(e.clientY / window.innerHeight - 0.5);
        };
        window.addEventListener("pointermove", onMove, { passive: true });
        return () => window.removeEventListener("pointermove", onMove);
    }, [reduce, px, py]);
    const nameX = useTransform(sx, (v) => v * 22);
    const nameY = useTransform(sy, (v) => v * 12);
    const roleX = useTransform(sx, (v) => v * 12);
    const roleY = useTransform(sy, (v) => v * 7);
    const restX = useTransform(sx, (v) => v * 5);
    const restY = useTransform(sy, (v) => v * 3);

    const markLit = useCallback(() => setLit(true), []);

    // Scroll to the projects, then hand keyboard focus to their heading so screen readers announce it
    function toProjects() {
        window.setTimeout(() => document.getElementById("projects-heading")?.focus({ preventScroll: true }), 0);
    }

    // Each part rises into place once the name has formed
    const enter = (delay: number) =>
        reduce
            ? {}
            : {
                  initial: { opacity: 0, y: 16 },
                  animate: formed ? { opacity: 1, y: 0 } : undefined,
                  transition: { duration: 1, ease, delay },
              };

    return (
        <section id="home" ref={ref} className="hero">
            <div className={lit ? "sky sky--lit" : "sky"} aria-hidden>
                <Suspense fallback={null}>
                    <Lake className="scene-fade" progress={scrollYProgress} lift={contentY} layout={layout} onReady={markLit} />
                </Suspense>
            </div>
            <div className="hero__scrim" aria-hidden />

            <motion.div className="hero__content" style={{ y: contentY, opacity: contentOpacity }}>
                <h1 className="title">
                    {/* the animated lines are visual only; screen readers get the whole heading at once */}
                    <span className="sr-only">{hero.greeting} {hero.rolePrefix}{hero.role}{hero.roleSuffix}</span>
                    <motion.span className="title__name" style={{ x: nameX, y: nameY }} aria-hidden>
                        {/* each letter glides up from behind its word's bottom edge, one after another */}
                        <span className="title__glyphs">
                            {words.map(({ word, start }, w) => (
                                <span key={w}>
                                    {w > 0 && " "}
                                    <span className="title__word">
                                        {/* marks where the word starts and its baseline, for the reflection */}
                                        <span className="title__base" />
                                        {[...word].map((ch, i) => (
                                            <motion.span
                                                key={i}
                                                className="title__rise"
                                                initial={reduce ? false : { y: "115%", opacity: 0 }}
                                                animate={{ y: "0%", opacity: 1 }}
                                                transition={{ duration: 1.3, ease, delay: 0.25 + (start + i) * 0.045 }}
                                            >
                                                <span className="title__char">{ch}</span>
                                            </motion.span>
                                        ))}
                                    </span>
                                </span>
                            ))}
                        </span>
                    </motion.span>
                    <motion.span className="title__role" style={{ x: roleX, y: roleY }} aria-hidden>
                        <motion.span className="title__role-in" {...enter(0)}>
                            {hero.rolePrefix}
                            <em>
                                {/* the caret rides on the last typed letter, so it ends right after the phrase */}
                                {roleChars.map((ch, i) => (
                                    <span
                                        key={i}
                                        className={[
                                            i < typed ? "" : "is-untyped",
                                            caret && (i === typed - 1 || (typed === 0 && i === 0)) ? (typed === 0 ? "has-caret-before" : "has-caret") : "",
                                        ].join(" ").trim() || undefined}
                                    >
                                        {ch}
                                    </span>
                                ))}
                            </em>
                            {hero.roleSuffix}
                        </motion.span>
                    </motion.span>
                </h1>

                <motion.div style={{ x: restX, y: restY }}>
                    <motion.div {...enter(0.55)}>
                        <p className="hero__sub">{hero.subheading}</p>
                        <div className="hero__actions">
                            <a className="hero__cta" href="#projects" onClick={toProjects}>
                                <span className="moon" aria-hidden />
                                {hero.cta}
                                <ArrowDown aria-hidden size={18} strokeWidth={2.25} />
                            </a>
                            <a className="text-link" href={links.linkedin} target="_blank" rel="noopener noreferrer">
                                <span className="moon" aria-hidden />
                                {footer.linkedin}
                            </a>
                            <a className="text-link" href={links.github} target="_blank" rel="noopener noreferrer">
                                <span className="moon" aria-hidden />
                                {footer.github}
                            </a>
                        </div>
                    </motion.div>
                </motion.div>
            </motion.div>
        </section>
    );
}

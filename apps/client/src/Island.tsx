import React from "react";
function tree(x: number, y: number, h: number, c: string) {
  return (
    <g
      key={x}
      transform={"translate(" + x + " " + y + ") scale(" + h / 100 + ")"}
      fill={c}
    >
      <path d="M-2 0v-20h-22l12-16-9 1 12-21-7 2L0-100l16 46-7-2 12 21-9-1 12 16H2V0z" />
      <path fill="#fff" opacity=".11" d="M0-100v80h-24l12-16-9 1 12-21-7 2Z" />
    </g>
  );
}
export function Island() {
  return (
    <svg
      className="island"
      aria-hidden
      viewBox="0 0 1000 218"
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id="sky" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#c3dfdc" />
          <stop offset=".66" stopColor="#ffefd2" />
        </linearGradient>
        <linearGradient id="sea" x1="0" x2=".2" y1="0" y2="1">
          <stop stopColor="#b4d5cd" />
          <stop offset="1" stopColor="#6da99f" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="#e6efe2" />
          <stop offset=".26" stopColor="#e6efe2" stopOpacity=".97" />
          <stop offset=".59" stopColor="#e6efe2" stopOpacity="0" />
        </linearGradient>
        <filter id="paper">
          <feTurbulence
            baseFrequency=".52"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
      </defs>
      <path fill="url(#sky)" d="M0 0h1000v218H0z" />
      <circle cx="636" cy="77" r="43" fill="#ffdc94" />
      <circle cx="636" cy="77" r="40" fill="#fff1bc" />
      <path
        fill="#fffaec"
        opacity=".8"
        d="M351 64q59-4 79-16t53 1q40-3 53 9l50 4ZM731 36l49-5q22-19 50-2l56 8ZM565 93l89-8 45 7Z"
      />
      <path
        fill="#abc6b7"
        d="M0 145 320 80 430 110 502 66 522 74 546 68 616 110 677 93 698 99 777 56 858 91 990 41 1000 140Z"
      />
      <path
        fill="#7eaaa0"
        d="M230 139l210-55 35 13 24-2 46 16 43-6 68 24 63-26 105 10 130-52 46-7v95Z"
      />
      <path
        fill="#5a9287"
        d="M930 93l70-22v66H837zM401 109l95 6 48 14 59 7H400z"
      />
      <path fill="url(#sea)" d="M0 136h1000v90H0z" />
      {Array.from({ length: 58 }, (_, i) => (
        <rect
          key={i}
          x={420 + ((i * 113) % 592)}
          y={137 + ((i * 17) % 81)}
          width={6 + ((i * 27) % 57)}
          height={1 + (i % 2)}
          rx="1"
          fill={i % 4 ? "#e6f0db" : "#44877b"}
          opacity=".44"
        />
      ))}
      {Array.from({ length: 11 }, (_, i) => (
        <path
          key={i}
          stroke="#fff3bc"
          strokeWidth="3"
          opacity=".85"
          d={
            "M" +
            (600 + ((i * 13) % 35)) +
            " " +
            (139 + i * 6) +
            "h" +
            (55 - i * 3)
          }
        />
      ))}
      <path
        fill="#316a60"
        opacity=".39"
        d="M680 165h320l-60 13-19 20-58-9-38 8-72-21Z"
      />
      <path
        fill="#397866"
        d="M666 164q67-12 100-39 45-16 94-4l70-37 70 33v47z"
      />
      {Array.from({ length: 29 }, (_, i) =>
        tree(
          693 + i * 11,
          160 - i * 0.56,
          25 + ((i * 17) % 39) + i,
          i % 2 ? "#4a806b" : "#659372",
        ),
      )}
      <path fill="#b7bf75" d="M664 163q61-5 106-35l80-10 67 23 83-6v28z" />
      {tree(765, 137, 77, "#276559")}
      {tree(787, 132, 101, "#325f51")}
      {tree(903, 138, 119, "#396d5a")}
      {tree(925, 141, 90, "#244f47")}
      <g transform="translate(799 79)">
        <path
          fill="none"
          stroke="#fff9e8"
          opacity=".72"
          strokeWidth="4"
          strokeLinecap="round"
          d="M54 7q0-12-18-14t-25-13"
        />
        <path fill="#9a5039" d="M49 22V5h8v17Z" />
        <path fill="#fff0c9" d="M3 53V29L26 0l24 27v26z" />
        <path fill="#c98957" d="M48 29h35v24H48Z" />
        <path fill="#c06440" d="M26 0h36l25 31H48Z" />
        <path
          fill="none"
          stroke="#854831"
          strokeWidth="4"
          d="M-2 33 25 0l24 31h38"
        />
        <path
          fill="#734d36"
          d="M20 53V33h10v20ZM21 17h8v9h-8zM55 34h10v12H55ZM71 34h9v12h-9Z"
        />
        <path fill="#ffd887" d="M56 35h8v9h-8zM72 35h7v9h-7zM22 18h6v7h-6z" />
      </g>
      <path fill="#f0d69d" d="M819 132q48 9 1 16t14 18h24q-67-10-23-16t-8-18" />
      <path
        fill="#285a4e"
        d="M656 167l48-12 34 2 12-9 31 7 18 12h56l19-14 22 3 30-27 74-29v67z"
      />
      {tree(733, 162, 53, "#275f51")}
      {tree(749, 161, 40, "#204d46")}
      {tree(958, 159, 147, "#204d43")}
      {tree(995, 155, 121, "#173f3c")}
      <path fill="#fff8df" d="M568 121v36h-23zM572 134l12 23h-12z" />
      <path fill="#905c3e" d="M541 159h47l-7 6h-33Z" />
      <path
        fill="none"
        stroke="#40685e"
        strokeWidth="2"
        strokeLinecap="round"
        d="M537 43q7-1 11 5 4-8 12-9M566 28q4 0 7 3 4-6 8-5M590 49q5 0 7 3 2-5 8-6"
      />
      <path fill="#245a4d" d="M1000 166q-50-4-105 36l-109 16h214z" />
      {tree(943, 230, 77, "#154639")}
      {tree(970, 231, 104, "#1c5141")}
      {tree(990, 235, 77, "#123b39")}
      <path fill="url(#mist)" d="M0 0h1000v218H0z" />
      <rect
        width="100%"
        height="100%"
        filter="url(#paper)"
        opacity=".13"
        style={{ mixBlendMode: "multiply" }}
      />
    </svg>
  );
}

// src/even/g2Layout.ts
import { TextContainerProperty } from "@evenrealities/even_hub_sdk";

export function buildThreeRowLayout(initial: { row1: string; row2: string; row3: string }) {
  const rowH = 96;

  const row1 = new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: rowH,
    paddingLength: 2,
    containerID: 1,
    containerName: "row1",
    content: initial.row1,
    isEventCapture: 1
  });

  const row2 = new TextContainerProperty({
    xPosition: 0,
    yPosition: rowH,
    width: 576,
    height: rowH,
    paddingLength: 2,
    containerID: 2,
    containerName: "row2",
    content: initial.row2,
    isEventCapture: 0
  });

  const row3 = new TextContainerProperty({
    xPosition: 0,
    yPosition: rowH * 2,
    width: 576,
    height: rowH,
    paddingLength: 2,
    containerID: 3,
    containerName: "row3",
    content: initial.row3,
    isEventCapture: 0
  });

  return [row1, row2, row3];
}

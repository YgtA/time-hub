declare module "@evenrealities/even_hub_sdk" {
  export type TextContainerProperty = {
    containerID: number;
    xPosition: number;
    yPosition: number;
    width: number;
    height: number;
    borderWidth: number;
    paddingLength: number;
    isEventCapture: number;
  };

  export type OsEvent = {
    sysEvent?: { eventType?: number };
    textEvent?: { eventType?: number };
  };

  export const OsEventTypeList: {
    CLICK_EVENT: number;
    DOUBLE_CLICK_EVENT: number;
    SCROLL_TOP_EVENT: number;
    SCROLL_BOTTOM_EVENT: number;
  };

  export function waitForEvenAppBridge(): Promise<{
    setScreen(on: boolean): void;
    createStartUpPageContainer(args: {
      containerTotalNum: number;
      textObject: TextContainerProperty[];
    }): void;
    rebuildPageContainer(
      containerID: number,
      containerProps: Array<Pick<TextContainerProperty, "containerID" | "isEventCapture">>,
      text: Array<{ content: string }>
    ): void;
    subscribeOsEvent(cb: (evt: OsEvent) => void): void;
  }>;
}

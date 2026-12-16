/**
 * MotoGauge external legal, store, and closed-testing links.
 *
 * Notion에서 각 페이지 우측 상단 [공유(Share) > 웹에 게시(Publish)] 후 발급되는
 * 공개 URL (`https://<workspace>.notion.site/...`)로 교체해 사용하세요.
 */
export const APP_LINKS = {
  /** MotoGauge 영구 웹 호스팅 주소 */
  webAppUrl: 'https://motogauge.vercel.app',

  /**
   * 개인정보처리방침 공개 URL (Google Play Console / AdMob 심사 / 설정 화면 연결용)
   * TODO: Notion [공유 > 웹에 게시] 완료 후 발급된 공개 URL(*.notion.site)로 교체하세요.
   */
  privacyPolicyUrl: 'https://app.notion.com/p/4386b3f77fd881dda8dee0ac269abb13?pvs=204',

  /**
   * 비공개 테스트 참여 안내 공개 URL (테스터 모집 공유용)
   * TODO: Notion [공유 > 웹에 게시] 완료 후 발급된 공개 URL(*.notion.site)로 교체하세요.
   */
  closedTestingGuideUrl: 'https://app.notion.com/p/4386b3f77fd88124a9d2c2fbeaec6322?pvs=204',

  /** 제3자 광고 서비스(Google AdMob) 개인정보처리방침 */
  googlePrivacyPolicyUrl: 'https://policies.google.com/privacy',
} as const;

export const NOTION_INTERNAL_PAGES = {
  privacyPolicy: {
    id: '4386b3f7-7fd8-81dd-a8de-e0ac269abb13',
    title: 'MotoGauge - Privacy Policy',
    url: 'https://app.notion.com/p/4386b3f77fd881dda8dee0ac269abb13?pvs=204',
  },
  closedTestingGuide: {
    id: '4386b3f7-7fd8-8124-a9d2-c2fbeaec6322',
    title: 'MotoGauge - Closed Testing Guide (비공개 테스트 안내)',
    url: 'https://app.notion.com/p/4386b3f77fd88124a9d2c2fbeaec6322?pvs=204',
  },
} as const;

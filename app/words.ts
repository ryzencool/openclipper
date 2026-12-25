// What the user reads while a video is saved.
import type { NoMedia } from '../lib/media.ts'

const en = {
  finding: 'Finding the video…',
  downloading: 'Downloading %{progress}',
  transcribing: 'Writing it down…',
  more: '%{progress} · %{count} more',
  stop: 'Stop',
  saved: 'Saved “%{title}”',
  failed: 'Couldn’t save it: %{why}',
  noModel: 'Saving as text needs a speech to text model',
  retry: 'Try again',
  settings: 'Settings',
  silent: 'Nothing is said in it',
  mute: 'This video has no sound',
  none: 'There is no video behind this link',
  paid: 'A paid video or an episode can’t be saved',
  closed: 'Its author turned off downloads',
  login: 'This video can only be watched signed in',
  gone: 'The video was taken down',
  blocked: 'The site refused; try again later',
  human: 'The site needs you to pass its check first',
  expired: 'This link no longer opens; copy it from the site again',
  unreadable: 'The site gave no address for this video',
} satisfies Record<string, string> & Record<NoMedia, string>

export type Word = keyof typeof en

const WORDS: Record<string, Record<Word, string>> = {
  en,
  'zh-CN': {
    finding: '正在找视频…',
    downloading: '正在下载 %{progress}',
    transcribing: '正在转成文字…',
    more: '%{progress} · 还有 %{count} 个',
    stop: '停止',
    saved: '已保存《%{title}》',
    failed: '没能保存：%{why}',
    noModel: '转成文字需要一个语音转文字的模型',
    retry: '重试',
    settings: '去设置',
    silent: '里面没有人说话',
    mute: '这个视频没有声音',
    none: '这个链接里没有视频',
    paid: '番剧、付费视频不能保存',
    closed: '作者关闭了下载',
    login: '这个视频登录后才能看',
    gone: '视频已经不在了',
    blocked: '网站拒绝了，过一会儿再试',
    human: '要先通过网站的人工验证',
    expired: '这个链接打不开了，去网站重新复制一个',
    unreadable: '网站没有给出视频地址',
  },
  'zh-TW': {
    finding: '正在找影片…',
    downloading: '正在下載 %{progress}',
    transcribing: '正在轉成文字…',
    more: '%{progress} · 還有 %{count} 個',
    stop: '停止',
    saved: '已儲存《%{title}》',
    failed: '沒能儲存：%{why}',
    noModel: '轉成文字需要一個語音轉文字的模型',
    retry: '重試',
    settings: '去設定',
    silent: '裡面沒有人說話',
    mute: '這個影片沒有聲音',
    none: '這個連結裡沒有影片',
    paid: '番劇、付費影片不能儲存',
    closed: '作者關閉了下載',
    login: '這個影片登入後才能看',
    gone: '影片已經不在了',
    blocked: '網站拒絕了，過一會兒再試',
    human: '要先通過網站的人工驗證',
    expired: '這個連結打不開了，去網站重新複製一個',
    unreadable: '網站沒有給出影片位址',
  },
}

/** `word` in the app's language. */
export function say(locale: string, word: Word, values: Record<string, string | number> = {}): string {
  return WORDS[locale in WORDS ? locale : 'en'][word].replace(/%\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''))
}

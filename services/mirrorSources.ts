/**
 * PyPI 镜像源清单：设置页与「环境」页共用同一份，避免两处配置漂移。
 * value 直接写入 AppSettings.pypiMirrorUrl，labelKey 指向 settings.mirrorSources。
 */
export interface MirrorSource {
    value: string;
    labelKey: string;
}

export const PYPI_MIRRORS: MirrorSource[] = [
    { value: 'https://mirrors.aliyun.com/pypi/simple/', labelKey: 'settings.mirrorSources.aliyun' },
    { value: 'https://pypi.tuna.tsinghua.edu.cn/simple', labelKey: 'settings.mirrorSources.tsinghua' },
    { value: 'https://pypi.mirrors.ustc.edu.cn/simple/', labelKey: 'settings.mirrorSources.ustc' },
    {
        value: 'https://repo.huaweicloud.com/repository/pypi/simple',
        labelKey: 'settings.mirrorSources.huawei'
    },
    {
        value: 'https://mirrors.cloud.tencent.com/pypi/simple/',
        labelKey: 'settings.mirrorSources.tencent'
    },
    { value: 'https://pypi.org/simple/', labelKey: 'settings.mirrorSources.official' }
];

export const DEFAULT_MIRROR = PYPI_MIRRORS[0].value;

export function mirrorLabelKey(url: string): string {
    return PYPI_MIRRORS.find((source) => source.value === url)?.labelKey || url;
}

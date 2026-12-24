/**
 * PyPI 镜像源清单：设置页与「环境」页共用同一份，避免两处配置漂移。
 * value 直接写入 AppSettings.pypiMirrorUrl。
 */
export interface MirrorSource {
    value: string;
    label: string;
}

export const PYPI_MIRRORS: MirrorSource[] = [
    { value: 'https://mirrors.aliyun.com/pypi/simple/', label: '阿里云' },
    { value: 'https://pypi.tuna.tsinghua.edu.cn/simple', label: '清华大学' },
    { value: 'https://pypi.mirrors.ustc.edu.cn/simple/', label: '中科大' },
    { value: 'https://repo.huaweicloud.com/repository/pypi/simple', label: '华为云' },
    { value: 'https://mirrors.cloud.tencent.com/pypi/simple/', label: '腾讯云' },
    { value: 'https://pypi.org/simple/', label: '官方源' }
];

export const DEFAULT_MIRROR = PYPI_MIRRORS[0].value;

export function mirrorLabel(url: string): string {
    return PYPI_MIRRORS.find((source) => source.value === url)?.label || url;
}

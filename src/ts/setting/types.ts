import type { Database } from '../storage/database.svelte';
import type { CustomComponentId, CustomComponentProps } from './customComponents';
import type { InputCommitMode } from '../inputCommit';

export interface SettingContext {
    db: Database;
    // Optional binding root. Defaults to DBState.db for backwards compatibility.
    target?: object;
    // Only SettingSlider and SettingNumber implement 'block'; other wrappers fall back to 'stacked'.
    layout?: 'stacked' | 'row' | 'block';
    compact?: boolean;
}

export type SettingType = 
    | 'check'
    | 'text'
    | 'number'
    | 'textarea'
    | 'slider'
    | 'select'
    | 'radio'
    | 'segmented'
    | 'header'
    | 'button'
    | 'accordion'
    | 'custom';

// The first option is the fallback when a stored value is no longer offered, so list the safest one first.
export interface SelectOption {
    value: string;
    label?: string;
    // i18n key for translation — takes precedence over label
    labelKey?: string;
    // i18n key for an optional sub-description line (radio groups only)
    descriptionKey?: string;
    condition?: (ctx: SettingContext) => boolean;
}

export interface SegmentOption {
    value: string | number;
    label?: string;
    // i18n key for translation — takes precedence over label
    labelKey?: string;
    condition?: (ctx: SettingContext) => boolean;
}

export interface SettingOptions {
    reverse?: boolean;

    min?: number;
    max?: number;
    step?: number;
    fixed?: number;         // Decimal places for slider
    disableable?: boolean;  // Allow -1000 to disable (slider/number)
    customText?: string | ((value: number) => string);
    multiple?: number;      // Multiplier for display value
    
    selectOptions?: SelectOption[];
    
    segmentOptions?: SegmentOption[];
    
    placeholder?: string;
    hideText?: boolean;
    suggestions?: string[]; // Optional datalist suggestions; free-form input remains allowed
    // Display value when undefined; also restored when a disableable numeric field is enabled.
    defaultValue?: unknown;
    showTokenCount?: boolean;
    commitMode?: InputCommitMode;
    debounceMs?: number;
    
    inputClassName?: string;
    marginBottom?: boolean;
    suffix?: string | (() => string); // A function for translated units
    disabled?: boolean | ((ctx: SettingContext) => boolean);
    onCommit?: (value: number, ctx: SettingContext) => void | Promise<void>;

    onClick?: () => void | Promise<void>;
    
    level?: 'h2' | 'span' | 'warning';
    
    styled?: boolean;
    children?: SettingItem[];
}

export interface SettingItem {
    id: string;
    
    type: SettingType;
    
    labelKey?: string;
    
    fallbackLabel?: string;

    // Already-localized description for settings assembled inside a component.
    description?: string;
    
    helpKey?: string;

    helpUnrecommended?: boolean;

    showExperimental?: boolean;
    
    bindKey?: keyof Database;
    
    // Path for nested object binding (e.g., 'promptSettings.assistantPrefill')
    // Takes precedence over bindKey if both are specified
    bindPath?: string;
    
    condition?: (ctx: SettingContext) => boolean;
    
    options?: SettingOptions;
    
    keywords?: string[];

    // Custom CSS classes for the main container or label
    classes?: string;
    // Custom CSS classes for the outer container wrapper
    containerClasses?: string;
        
    componentId?: CustomComponentId;
    
    componentProps?: CustomComponentProps;

    getValue?: (db: Database, ctx?: SettingContext) => any;

    setValue?: (db: Database, val: any, ctx?: SettingContext) => void;

    onChange?: (val: any, ctx: SettingContext) => void;
}

export interface SettingCategory {
    id: string;
    labelKey: string;
    icon?: string;
    items: SettingItem[];
}

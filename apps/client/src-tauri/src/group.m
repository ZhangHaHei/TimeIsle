#import <Foundation/Foundation.h>

bool timeisle_group_path(char *buffer, size_t capacity) {
    @autoreleasepool {
        NSURL *url = [NSFileManager.defaultManager
            containerURLForSecurityApplicationGroupIdentifier:@"group.com.zhanghahei.timeisle"];
        return url && [url getFileSystemRepresentation:buffer maxLength:capacity];
    }
}
